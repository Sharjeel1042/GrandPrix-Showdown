// Resource disposal: frees GPU geometry, materials and textures of an object tree.
import type { Material, Object3D, Texture } from 'three';

function disposeMaterial(m: Material, seen: Set<unknown>): void {
  if (seen.has(m)) return;
  seen.add(m);
  for (const key of Object.keys(m)) {
    const v = (m as unknown as Record<string, unknown>)[key];
    if (v && typeof v === 'object' && (v as Texture).isTexture) {
      if (!seen.has(v)) { seen.add(v); (v as Texture).dispose(); }
    }
  }
  const uniforms = (m as unknown as { uniforms?: Record<string, { value: unknown }> }).uniforms;
  if (uniforms) {
    for (const u of Object.values(uniforms)) {
      const v = u.value as Texture | null;
      if (v && typeof v === 'object' && v.isTexture && !seen.has(v)) { seen.add(v); v.dispose(); }
    }
  }
  m.dispose();
}

/** Dispose every geometry / material / texture under root and detach it from its parent. */
export function disposeObject(root: Object3D): void {
  const seen = new Set<unknown>();
  root.traverse((o) => {
    const mesh = o as Object3D & { geometry?: { dispose(): void }; material?: Material | Material[]; dispose?: () => void };
    if (mesh.geometry && !seen.has(mesh.geometry)) { seen.add(mesh.geometry); mesh.geometry.dispose(); }
    if (mesh.material) {
      if (Array.isArray(mesh.material)) mesh.material.forEach((m) => disposeMaterial(m, seen));
      else disposeMaterial(mesh.material, seen);
    }
    // InstancedMesh owns instance buffers.
    if ((o as unknown as { isInstancedMesh?: boolean }).isInstancedMesh && typeof mesh.dispose === 'function') mesh.dispose();
  });
  root.removeFromParent();
}
