import { Matrix4, Quaternion, Vector2, Vector3, type PerspectiveCamera, Raycaster } from 'three';
import { CLICK_DRAG_TOLERANCE } from '../input';
import { BASE_PLANET_RADIUS } from './surface';

/** Closest zoom: camera-to-focus distance, in cell spacings (a squad fills much of the view). */
const MIN_DISTANCE_CELLS = 0.55;
/** The camera stays at least this high above the ground under it, in cell spacings. */
const MIN_CLEARANCE_CELLS = 0.12;
/** Initial distance from the camera to the focus point (world units, same on every planet). */
const START_DISTANCE = BASE_PLANET_RADIUS * 1.1;
/** Exponential approach rate of the focus height to the ground under the focus (1/s). */
const LIFT_RATE = 8;
/** Initial tilt (radians from straight down). */
const START_TILT = 0.25;
/** Farthest zoom: camera-to-focus distance, in planet radii. */
const MAX_DISTANCE_RADII = 3;
/** Steepest tilt towards the horizon (radians from straight down, ~72 degrees). */
const MAX_TILT = 1.25;
/** Right-drag: heading change per dragged pixel (radians). */
const HEADING_SPEED = 0.006;
/** Right-drag: tilt change per dragged pixel (radians). */
const TILT_SPEED = 0.005;
/** Wheel zoom: log distance change per wheel pixel; pinch (ctrl + wheel) is stronger. */
const WHEEL_ZOOM = 0.0015;
const PINCH_ZOOM = 0.01;
/** Exponential approach rate of the zoom towards its target (1/s). Never overshoots. */
const ZOOM_RATE = 14;
/** Duration of a `flyTo` move (seconds). */
const FLIGHT_TIME = 0.7;
/** Decay rate of the pan inertia after releasing a drag (1/s). */
const INERTIA_DECAY = 10;
/** Largest rig rotation per frame while panning (radians), a guard against grazing hits. */
const MAX_PAN_STEP = 0.25;
/** A grab ray hitting the globe at a cosine of incidence below this pans by pixels instead. */
const GRAZING_COS = 0.08;

const X_AXIS = new Vector3(1, 0, 0);
const Y_AXIS = new Vector3(0, 1, 0);
const Z_AXIS = new Vector3(0, 0, 1);

interface Drag {
  pointerId: number;
  button: 0 | 2;
  startX: number;
  startY: number;
  x: number;
  y: number;
  /** Past the click threshold: the camera moves and the release is no click. */
  active: boolean;
  /** Left drag: the globe point held under the cursor (world, on the focus sphere). */
  grab: Vector3 | null;
  /** Left drag without a usable grab point: pixels moved since the last frame. */
  pendingX: number;
  pendingY: number;
  lastMoveTime: number;
}

/**
 * Camera for the planet view: a rig on the globe, free of pole and up-vector singularities.
 *
 * State: `frame` is an orthonormal frame at the focus point (x = right, y = forward along the
 * ground, z = local up = focus direction); `distance` from the focus point and `tilt` from
 * straight down. Heading is the frame's rotation about its own z axis. The camera orbits the
 * focus at the tilt, behind it along -y, and its orientation is `frame * rotX(tilt)`, so it never
 * uses lookAt or a world up vector.
 *
 * - Left drag pans: the rig rotates about the planet center so the ground point grabbed at the
 *   press stays under the cursor (falls back to pixel panning off the globe or at grazing angles).
 * - Right drag: horizontal changes the heading about the focus, vertical changes the tilt.
 * - Wheel / pinch zooms (towards the cursor when zooming in), with no change of tilt.
 */
export class GlobeCameraController {
  /** Sea-level radius of the globe. */
  private R = BASE_PLANET_RADIUS;
  /** Mean distance between neighboring cell centers (world units). */
  private cell = BASE_PLANET_RADIUS / 13;
  /** Height of the visible top above sea level at a unit direction (see `setGround`). */
  private ground: (dir: Vector3) => number = () => 0;
  /**
   * Height of the focus point above sea level: the rig orbits the ground under the focus, so
   * close up the camera turns around the point it looks at, also on high ground.
   */
  private lift = 0;
  private readonly frame = new Quaternion();
  private distance = START_DISTANCE;
  private targetDistance = START_DISTANCE;
  private tilt = START_TILT;
  private drag: Drag | null = null;
  private zoomAnchor: { x: number; y: number; point: Vector3 } | null = null;
  /** Pan inertia: rotation axis * angular speed (rad/s), world space. */
  private readonly velocity = new Vector3();
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly tmpQ = new Quaternion();
  private readonly tmpV = new Vector3();
  private readonly poseUp = new Vector3();
  private readonly poseFwd = new Vector3();
  private readonly poseTilt = new Quaternion();
  /** Scratch vectors for the per-frame paths (no garbage while the camera moves). */
  private readonly hitTmp = new Vector3();
  private readonly fromTmp = new Vector3();
  private readonly toTmp = new Vector3();
  private readonly rightTmp = new Vector3();
  private readonly fwdTmp = new Vector3();
  private readonly upTmp = new Vector3();
  private readonly groundTmp = new Vector3();
  /**
   * Canvas rectangle, read at each press and wheel event: per-frame picking during a drag or
   * zoom then never forces a layout.
   */
  private rect: DOMRect | null = null;
  /** A scripted move of the focus (`flyTo`); any user input cancels it. */
  private flight: { from: Quaternion; to: Quaternion; t: number } | null = null;

  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly dom: HTMLElement,
  ) {}

  /**
   * Height above sea level (world units) of the visible top at a unit direction: keeps the
   * camera above hills and mountains and the focus on the ground.
   */
  setGround(ground: (dir: Vector3) => number): void {
    this.ground = ground;
    this.lift = Math.max(0, ground(this.focusDirection()));
  }

  /**
   * Recenter on a direction (unit vector from the planet center), north up. `cellSpacing` (world
   * units) sets the closest zoom.
   */
  reset(focus: Vector3, radius: number, cellSpacing: number): void {
    this.R = radius;
    this.cell = cellSpacing;
    const up = focus.clone().normalize();
    const north = Y_AXIS.clone().addScaledVector(up, -up.y);
    if (north.lengthSq() < 1e-8) north.set(0, 0, -1).addScaledVector(up, -up.z);
    north.normalize();
    const right = new Vector3().crossVectors(north, up);
    this.frame.setFromRotationMatrix(new Matrix4().makeBasis(right, north, up));
    this.distance = this.targetDistance = START_DISTANCE;
    this.tilt = START_TILT;
    this.velocity.set(0, 0, 0);
    this.zoomAnchor = null;
    this.lift = Math.max(0, this.ground(up));
    this.clampDistance();
    this.distance = this.targetDistance;
    this.applyPose();
  }

  /**
   * Smoothly move the focus to a direction (unit vector from the planet center), keeping the
   * heading and tilt, and zoom to `distance` (camera-to-focus, clamped) when given.
   */
  flyTo(focus: Vector3, distance?: number): void {
    const up = this.tmpV.copy(Z_AXIS).applyQuaternion(this.frame);
    const turn = new Quaternion().setFromUnitVectors(up, focus.clone().normalize());
    this.flight = { from: this.frame.clone(), to: turn.multiply(this.frame).normalize(), t: 0 };
    this.velocity.set(0, 0, 0);
    this.zoomAnchor = null;
    if (distance !== undefined) {
      this.targetDistance = distance;
      this.clampDistance();
    }
  }

  /** Current focus direction (unit vector from the planet center). */
  focusDirection(): Vector3 {
    return new Vector3().copy(Z_AXIS).applyQuaternion(this.frame);
  }

  /** The distance the zoom is heading for (camera to focus, world units). */
  get zoomTarget(): number {
    return this.targetDistance;
  }

  /** Attach the input listeners; returns the detach function. */
  attach(): () => void {
    const dom = this.dom;
    const prevTouchAction = dom.style.touchAction;
    dom.style.touchAction = 'none';
    const onContextMenu = (e: Event) => e.preventDefault();
    dom.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
    dom.addEventListener('contextmenu', onContextMenu);
    return () => {
      dom.style.touchAction = prevTouchAction;
      dom.removeEventListener('pointerdown', this.onPointerDown);
      window.removeEventListener('pointermove', this.onPointerMove);
      window.removeEventListener('pointerup', this.onPointerUp);
      window.removeEventListener('pointercancel', this.onPointerUp);
      dom.removeEventListener('wheel', this.onWheel);
      dom.removeEventListener('contextmenu', onContextMenu);
    };
  }

  /** Advance damping and panning by `dt` seconds and write the camera pose. */
  update(dt: number): void {
    dt = Math.min(Math.max(dt, 0), 0.1);
    const lift = Math.max(0, this.ground(this.poseUp.copy(Z_AXIS).applyQuaternion(this.frame)));
    this.lift += (lift - this.lift) * (1 - Math.exp(-LIFT_RATE * dt));
    this.clampDistance();
    const before = this.distance;
    this.distance += (this.targetDistance - this.distance) * (1 - Math.exp(-ZOOM_RATE * dt));
    if (Math.abs(this.targetDistance - this.distance) < 1e-4 * this.distance)
      this.distance = this.targetDistance;
    const zooming = this.distance !== before;
    const flight = this.flight;
    if (flight) {
      flight.t = Math.min(1, flight.t + dt / FLIGHT_TIME);
      const k = flight.t * flight.t * (3 - 2 * flight.t);
      this.frame.slerpQuaternions(flight.from, flight.to, k).normalize();
      if (flight.t >= 1) this.flight = null;
    }
    this.applyPose();

    const drag = this.drag;
    if (drag?.active && drag.button === 0) {
      const angle = this.panStep(drag);
      if (dt > 0) {
        // Smoothed angular velocity, for inertia on release.
        this.velocity.multiplyScalar(0.5).addScaledVector(this.tmpV, (0.5 * angle) / dt);
      }
    } else if (!drag?.active) {
      if (this.zoomAnchor && zooming) {
        const hit = this.hitAt(this.zoomAnchor.x, this.zoomAnchor.y, this.hitTmp);
        if (hit) this.rotateRig(hit, this.zoomAnchor.point);
        else this.zoomAnchor = null;
      } else this.zoomAnchor = null;
      const speed = this.velocity.length();
      if (speed > 1e-4) {
        this.tmpQ.setFromAxisAngle(this.tmpV.copy(this.velocity).divideScalar(speed), speed * dt);
        this.frame.premultiply(this.tmpQ).normalize();
        this.velocity.multiplyScalar(Math.exp(-INERTIA_DECAY * dt));
      } else this.velocity.set(0, 0, 0);
    }
    this.applyPose();
  }

  /** Camera height above sea level (world units). */
  get height(): number {
    return this.camera.position.length() - this.R;
  }

  /** Camera height above the ground under it (world units). */
  get heightAboveGround(): number {
    const p = this.camera.position;
    return p.length() - this.R - Math.max(0, this.ground(this.groundTmp.copy(p).normalize()));
  }

  // --- pose -------------------------------------------------------------------------------

  private minDistance(): number {
    // |Rf up + d v| >= H with v . up = cos(tilt), Rf the focus radius: the camera stays
    // MIN_CLEARANCE above the ground under it (where it was last frame) and the focus.
    const c = Math.cos(this.tilt);
    const Rf = this.R + this.lift;
    const under = Math.max(0, this.ground(this.groundTmp.copy(this.camera.position).normalize()));
    const H = this.R + Math.max(this.lift, under) + MIN_CLEARANCE_CELLS * this.cell;
    const d = -Rf * c + Math.sqrt(Math.max(0, Rf * Rf * c * c + H * H - Rf * Rf));
    return Math.max(d, MIN_DISTANCE_CELLS * this.cell);
  }

  private clampDistance(): void {
    const lo = this.minDistance();
    const hi = this.R * MAX_DISTANCE_RADII;
    this.targetDistance = Math.min(hi, Math.max(lo, this.targetDistance));
    this.distance = Math.min(hi, Math.max(lo, this.distance));
  }

  private applyPose(): void {
    const up = this.poseUp.copy(Z_AXIS).applyQuaternion(this.frame);
    const fwd = this.poseFwd.copy(Y_AXIS).applyQuaternion(this.frame);
    const c = Math.cos(this.tilt);
    const s = Math.sin(this.tilt);
    this.camera.position
      .copy(up)
      .multiplyScalar(this.R + this.lift + this.distance * c)
      .addScaledVector(fwd, -this.distance * s);
    this.camera.quaternion
      .copy(this.frame)
      .multiply(this.poseTilt.setFromAxisAngle(X_AXIS, this.tilt));
    this.camera.updateMatrixWorld();
  }

  // --- picking ----------------------------------------------------------------------------

  /**
   * The point on the focus sphere (sea level plus the focus height) under a client position (written to `out`, a new vector
   * by default), or null (miss or grazing).
   */
  private hitAt(clientX: number, clientY: number, out = new Vector3()): Vector3 | null {
    const rect = (this.rect ??= this.dom.getBoundingClientRect());
    if (rect.width === 0 || rect.height === 0) return null;
    this.ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const { origin, direction } = this.raycaster.ray;
    const b = origin.dot(direction);
    const Rf = this.R + this.lift;
    const c = origin.lengthSq() - Rf * Rf;
    const disc = b * b - c;
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    if (t < 0) return null;
    const hit = out.copy(origin).addScaledVector(direction, t);
    if (-hit.dot(direction) / Rf < GRAZING_COS) return null;
    return hit;
  }

  /**
   * Rotate the rig about the planet center so the ray that now hits `from` would hit `to`.
   * Leaves the rotation axis (unit) in tmpV and returns the angle.
   */
  private rotateRig(from: Vector3, to: Vector3): number {
    const a = this.fromTmp.copy(from).normalize();
    const b = this.toTmp.copy(to).normalize();
    const axis = this.tmpV.crossVectors(a, b);
    const sin = axis.length();
    if (sin < 1e-9) {
      axis.set(0, 0, 0);
      return 0;
    }
    axis.divideScalar(sin);
    const angle = Math.min(Math.atan2(sin, a.dot(b)), MAX_PAN_STEP);
    this.frame.premultiply(this.tmpQ.setFromAxisAngle(axis, angle)).normalize();
    this.applyPose();
    return angle;
  }

  /** One frame of left-drag panning; leaves the axis in tmpV and returns the angle. */
  private panStep(drag: Drag): number {
    const hit = this.hitAt(drag.x, drag.y, this.hitTmp);
    if (hit && drag.grab) {
      drag.pendingX = drag.pendingY = 0;
      return this.rotateRig(hit, drag.grab);
    }
    if (hit) {
      // Back on the globe after pixel panning: hold the new point from here on.
      drag.grab = hit.clone();
      drag.pendingX = drag.pendingY = 0;
      this.tmpV.set(0, 0, 0);
      return 0;
    }
    drag.grab = null;
    const dx = drag.pendingX;
    const dy = drag.pendingY;
    drag.pendingX = drag.pendingY = 0;
    if (dx === 0 && dy === 0) {
      this.tmpV.set(0, 0, 0);
      return 0;
    }
    // Pixel panning: the ground at the focus moves with the cursor.
    const viewH = this.dom.clientHeight || 1;
    const worldPerPx =
      (2 * this.distance * Math.tan((this.camera.fov * Math.PI) / 180 / 2)) / viewH;
    const right = this.rightTmp.copy(X_AXIS).applyQuaternion(this.frame);
    const fwd = this.fwdTmp.copy(Y_AXIS).applyQuaternion(this.frame);
    const up = this.upTmp.copy(Z_AXIS).applyQuaternion(this.frame);
    // The camera moves opposite to the drag: left for a drag right, forward for a drag down.
    const move = right.multiplyScalar(-dx).addScaledVector(fwd, dy);
    const px = move.length();
    const axis = this.tmpV.crossVectors(up, move).normalize();
    const angle = Math.min((px * worldPerPx) / (this.R + this.lift), MAX_PAN_STEP);
    this.frame.premultiply(this.tmpQ.setFromAxisAngle(axis, angle)).normalize();
    this.applyPose();
    return angle;
  }

  // --- input ------------------------------------------------------------------------------

  private readonly onPointerDown = (e: PointerEvent) => {
    if (this.drag || (e.button !== 0 && e.button !== 2)) return;
    this.flight = null;
    this.rect = this.dom.getBoundingClientRect();
    this.velocity.set(0, 0, 0);
    this.zoomAnchor = null;
    this.drag = {
      pointerId: e.pointerId,
      button: e.button,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      active: false,
      grab: null,
      pendingX: 0,
      pendingY: 0,
      lastMoveTime: performance.now(),
    };
  };

  private readonly onPointerMove = (e: PointerEvent) => {
    const drag = this.drag;
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    drag.lastMoveTime = performance.now();
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) <= CLICK_DRAG_TOLERANCE)
        return;
      drag.active = true;
      // Apply the movement since the press, so the threshold causes no lag.
      if (drag.button === 0) {
        drag.grab = this.hitAt(drag.startX, drag.startY);
        drag.pendingX = e.clientX - drag.startX;
        drag.pendingY = e.clientY - drag.startY;
      } else this.orbit(e.clientX - drag.startX, e.clientY - drag.startY);
      return;
    }
    if (drag.button === 0) {
      drag.pendingX += dx;
      drag.pendingY += dy;
    } else this.orbit(dx, dy);
  };

  private readonly onPointerUp = (e: PointerEvent) => {
    const drag = this.drag;
    if (!drag || e.pointerId !== drag.pointerId) return;
    this.drag = null;
    // Inertia only for a release while still moving.
    if (drag.button !== 0 || !drag.active || performance.now() - drag.lastMoveTime > 40)
      this.velocity.set(0, 0, 0);
  };

  private readonly onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.flight = null;
    this.rect = this.dom.getBoundingClientRect();
    const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
    const k = e.ctrlKey ? PINCH_ZOOM : WHEEL_ZOOM;
    this.targetDistance *= Math.exp(Math.max(-1, Math.min(1, px * k)));
    this.clampDistance();
    // Zooming in heads for the point under the cursor; zooming out backs away from the focus.
    if (px < 0 && !this.drag?.active) {
      const hit = this.hitAt(e.clientX, e.clientY);
      this.zoomAnchor = hit ? { x: e.clientX, y: e.clientY, point: hit } : null;
    } else this.zoomAnchor = null;
  };

  /** Right drag: heading about the focus (horizontal) and tilt (vertical). */
  private orbit(dx: number, dy: number): void {
    // Dragging right turns the world counterclockwise on screen; dragging up tilts to the horizon.
    this.frame.multiply(this.tmpQ.setFromAxisAngle(Z_AXIS, -dx * HEADING_SPEED)).normalize();
    this.tilt = Math.min(MAX_TILT, Math.max(0, this.tilt - dy * TILT_SPEED));
    this.clampDistance();
    this.applyPose();
  }
}
