// 3D rotating car preview used behind the menus and in the garage. Its own small scene.
import {
  AmbientLight, CircleGeometry, Color, DirectionalLight, Fog, GridHelper, Group, HemisphereLight, Mesh, MeshBasicMaterial,
  MeshLambertMaterial, PerspectiveCamera, RingGeometry, Scene, type BufferGeometry,
} from 'three';
import { getCar } from '../data/cars';
import { buildCarVisual, carMaterial, WHEEL_RADIUS, WHEELS, type CarVisual } from '../vehicle/CarModel';

export class GaragePreview {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(38, 1, 0.1, 200);
  private readonly turntable = new Group();
  private car: CarVisual | null = null;
  private carId = '';
  private readonly wheels: Mesh[] = [];
  private angle = 0.6;
  private ring: Mesh;

  constructor(private readonly bodyGeo: (id: string) => BufferGeometry, private readonly wheelGeo: BufferGeometry) {
    this.scene.background = new Color(0x0a0e18);
    this.scene.fog = new Fog(0x0a0e18, 14, 40);
    this.scene.add(new HemisphereLight(0xbfd4ff, 0x202030, 1.4));
    this.scene.add(new AmbientLight(0xffffff, 0.25));
    const key = new DirectionalLight(0xffffff, 2.2);
    key.position.set(4, 7, 5);
    this.scene.add(key);
    const rim = new DirectionalLight(0x6a8cff, 1.4);
    rim.position.set(-5, 3, -6);
    this.scene.add(rim);
    const floor = new Mesh(new CircleGeometry(4.2, 48), new MeshLambertMaterial({ color: 0x1a2030 }));
    floor.rotation.x = -Math.PI / 2;
    this.turntable.add(floor);
    this.ring = new Mesh(new RingGeometry(4.2, 4.35, 64), new MeshBasicMaterial({ color: 0xff2d3a }));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.01;
    this.scene.add(this.ring);
    const grid = new GridHelper(60, 40, 0x223048, 0x161e30);
    grid.position.y = -0.01;
    this.scene.add(grid);
    this.scene.add(this.turntable);
  }

  setCar(id: string): void {
    if (id === this.carId) return;
    this.carId = id;
    if (this.car) {
      this.car.material.dispose();
      (this.car.flame.material as MeshBasicMaterial).dispose();
      this.car.aura.geometry.dispose();
      (this.car.aura.material as MeshBasicMaterial).dispose();
      this.car.root.removeFromParent();
      this.wheels.forEach((w) => w.removeFromParent());
      this.wheels.length = 0;
    }
    const def = getCar(id);
    this.car = buildCarVisual(def, this.bodyGeo(id));
    const wmat = carMaterial();
    for (const w of WHEELS) {
      const m = new Mesh(this.wheelGeo, wmat);
      m.position.set(w.x, WHEEL_RADIUS, w.z);
      m.scale.set(w.front ? 0.95 : 1.1, 1, 1);
      this.car.root.add(m);
      this.wheels.push(m);
    }
    this.turntable.add(this.car.root);
    (this.ring.material as MeshBasicMaterial).color.setHex(def.colors.accent);
  }

  /** wide = place the car to the right of the screen (menus with a left panel). */
  render(renderer: { render(s: Scene, c: PerspectiveCamera): void }, dt: number, aspect: number, wide: boolean): void {
    this.angle += dt * 0.45;
    this.turntable.rotation.y = this.angle;
    const cam = this.camera;
    cam.aspect = aspect;
    // Shift the look target along the camera's left so the car sits on the right of the screen.
    const k = wide && aspect > 1.1 ? 2.4 : 0;
    cam.position.set(7.8, 3.0, 7.8);
    cam.lookAt(-k * 0.707, 0.5, k * 0.707);
    cam.fov = aspect < 1 ? 55 : 34;
    cam.updateProjectionMatrix();
    renderer.render(this.scene, cam);
  }
}
