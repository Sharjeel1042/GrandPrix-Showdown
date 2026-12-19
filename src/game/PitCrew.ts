// Pit crews: one InstancedMesh (one draw call) of simple figures in team colours. A team's crew stands ready at its
// box while its car comes down the lane, surrounds the car (its real parked pose) during the service and stays until
// the car has left the box. AI cars get the same treatment.
import { BoxGeometry, BufferGeometry, Color, Euler, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PIT } from '../data/damage';
import { PIT_CREW } from '../data/effects';
import type { PitLane } from '../race/PitLane';
import type { TrackPath } from '../track/TrackPath';

/** PitState values used here (const enum in PitLane is not importable across isolated modules). */
const TO_BOX = 2, WAIT = 3, SERVICE = 4, RELEASE = 5;

/** Render pose of a race car plus its simulation (for the track position). */
export interface CrewCar {
  x: number; y: number; z: number; heading: number;
  readonly sim: { readonly q: { readonly s: number } };
}

/**
 * A crew member, feet at y = 0, facing +z. Vertex colour = shade; attribute aAlt = 1 on the parts drawn in the team's
 * second colour (helmet, shoulder stripe), 0 on the suit (team primary).
 */
function figureGeometry(h: number): BufferGeometry {
  const k = h / 1.78;
  const part = (w: number, ph: number, d: number, x: number, y: number, z: number, shade: number, alt: number): BufferGeometry => {
    const g = new BoxGeometry(w * k, ph * k, d * k).translate(x * k, y * k, z * k).toNonIndexed();
    const n = g.getAttribute('position').count;
    g.setAttribute('color', new Float32BufferAttribute(new Float32Array(n * 3).fill(shade), 3));
    g.setAttribute('aAlt', new Float32BufferAttribute(new Float32Array(n).fill(alt), 1));
    g.deleteAttribute('uv');
    return g;
  };
  return mergeGeometries([
    part(0.15, 0.84, 0.18, -0.11, 0.42, 0, 0.7, 0), // legs
    part(0.15, 0.84, 0.18, 0.11, 0.42, 0, 0.7, 0),
    part(0.17, 0.08, 0.26, -0.11, 0.04, 0.04, 0.12, 0), // boots
    part(0.17, 0.08, 0.26, 0.11, 0.04, 0.04, 0.12, 0),
    part(0.44, 0.6, 0.26, 0, 1.14, 0, 1.0, 0), // torso
    part(0.46, 0.1, 0.28, 0, 1.38, 0, 1.0, 1), // shoulder stripe
    part(0.11, 0.56, 0.13, -0.29, 1.12, 0.08, 0.9, 0), // arms, reaching slightly forward
    part(0.11, 0.56, 0.13, 0.29, 1.12, 0.08, 0.9, 0),
    part(0.12, 0.1, 0.14, -0.29, 0.8, 0.12, 0.12, 0), // gloves
    part(0.12, 0.1, 0.14, 0.29, 0.8, 0.12, 0.12, 0),
    part(0.27, 0.29, 0.3, 0, 1.6, 0, 1.0, 1), // helmet
    part(0.23, 0.09, 0.05, 0, 1.6, 0.15, 0.08, 0), // visor
  ])!;
}

export class PitCrew {
  readonly object: InstancedMesh;
  private readonly teamColor: Color[] = [];
  private readonly teamColor2: Color[] = [];
  private readonly color2: InstancedBufferAttribute;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly e = new Euler();
  private readonly p = new Vector3();
  private readonly sc = new Vector3();
  private readonly pt = { x: 0, y: 0, z: 0 };
  private readonly pose = { x: 0, y: 0, z: 0, heading: 0 };
  private time = 0;

  constructor(teams: number) {
    const max = teams * PIT_CREW.members.length;
    const geo = figureGeometry(PIT_CREW.height);
    this.color2 = new InstancedBufferAttribute(new Float32Array(max * 3).fill(1), 3);
    geo.setAttribute('aColor2', this.color2);
    const mat = new MeshLambertMaterial({ vertexColors: true });
    // Second team colour on the aAlt parts: per-instance aColor2 instead of instanceColor there.
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aAlt;\nattribute vec3 aColor2;')
        .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.xyz = mix(vColor.xyz, color.xyz * aColor2, aAlt);');
    };
    this.object = new InstancedMesh(geo, mat, max);
    this.object.frustumCulled = false;
    this.object.count = 0;
    this.object.visible = false;
    for (let i = 0; i < max; i++) this.object.setColorAt(i, new Color(1, 1, 1));
  }

  /** Team suit and helmet/stripe colours (box index order = CARS order), as hex. */
  setTeams(teams: readonly { primary: number; accent: number }[]): void {
    this.teamColor.length = 0;
    this.teamColor2.length = 0;
    for (const t of teams) {
      // Keep very dark suits readable in the shade of the garages.
      const c = new Color(t.primary);
      const hsl = { h: 0, s: 0, l: 0 };
      c.getHSL(hsl);
      if (hsl.l < 0.22) c.setHSL(hsl.h, hsl.s, 0.22);
      this.teamColor.push(c);
      this.teamColor2.push(new Color(t.accent));
    }
  }

  hide(): void {
    this.object.count = 0;
    this.object.visible = false;
  }

  /** cars[i] = interpolated render pose of race car i. */
  update(dt: number, path: TrackPath, pit: PitLane, cars: readonly CrewCar[], count: number): void {
    this.time += dt;
    const members = PIT_CREW.members;
    let n = 0;
    for (let k = 0; k < this.teamColor.length; k++) {
      const boxS = path.pitBoxS(k);
      const boxRel = PIT.boxFirst + k * PIT.boxSpacing;
      // The team car to serve: being serviced first, else coming to the box, else just leaving it.
      let car = -1, best = -1;
      for (let i = 0; i < count; i++) {
        if (pit.box[i] !== k) continue;
        const st = pit.state[i];
        const rel = path.rel(cars[i].sim.q.s);
        let pri = -1;
        if (st === SERVICE) pri = 3;
        else if ((st === TO_BOX || st === WAIT) && boxRel - rel < PIT_CREW.showWithin) pri = 2;
        else if (st === RELEASE && rel < boxRel + PIT.boxLength + 4) pri = 1;
        if (pri > best) { best = pri; car = i; }
      }
      if (car < 0) continue;
      const pose = this.pose;
      if (best === 3) {
        const c = cars[car];
        pose.x = c.x; pose.y = c.y; pose.z = c.z; pose.heading = c.heading;
      } else {
        path.pointAt(boxS, path.pitSide * path.pitBoxLat, this.pt);
        pose.x = this.pt.x; pose.y = this.pt.y; pose.z = this.pt.z; pose.heading = path.headingAt(boxS);
      }
      const ch = Math.cos(pose.heading), sh = Math.sin(pose.heading);
      // Car-frame +x is left; the fast lane is on the track side = left of the car when the pits are on the right.
      const laneX = path.pitSide > 0 ? 1 : -1;
      const working = best === 3;
      for (let m = 0; m < members.length; m++) {
        const mb = members[m];
        const lx = mb.lane ? Math.abs(mb.x) * laneX : mb.x;
        const wx = pose.x + lx * ch + mb.z * sh;
        const wz = pose.z - lx * sh + mb.z * ch;
        // Face the car centre.
        const yaw = Math.atan2(pose.x - wx, pose.z - wz);
        const kneel = mb.kneel && working;
        const bob = working && mb.kneel ? 0.04 * Math.sin(this.time * 14 + m * 1.7) : 0;
        this.p.set(wx, pose.y, wz);
        this.e.set(kneel ? 0.12 : 0, yaw, 0, 'YXZ');
        this.q.setFromEuler(this.e);
        this.sc.set(1, kneel ? 0.66 + bob : 1, 1);
        this.m.compose(this.p, this.q, this.sc);
        this.object.setMatrixAt(n, this.m);
        this.object.setColorAt(n, this.teamColor[k]);
        const c2 = this.teamColor2[k];
        this.color2.setXYZ(n, c2.r, c2.g, c2.b);
        n++;
      }
    }
    this.object.count = n;
    this.object.visible = n > 0;
    if (n > 0) {
      this.object.instanceMatrix.needsUpdate = true;
      if (this.object.instanceColor) this.object.instanceColor.needsUpdate = true;
      this.color2.needsUpdate = true;
    }
  }
}
