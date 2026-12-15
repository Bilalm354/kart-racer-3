import { BufferGeometry, Material, Object3D, Texture } from 'three';

const TEXTURE_KEYS = [
  'map',
  'alphaMap',
  'aoMap',
  'bumpMap',
  'emissiveMap',
  'envMap',
  'lightMap',
  'metalnessMap',
  'normalMap',
  'roughnessMap',
] as const;

/**
 * Dispose every unique GPU geometry, material and non-shared texture under a
 * Three.js Object3D subtree. Textures marked `userData.shared = true` are
 * kept alive for reuse across instances.
 */
export function disposeObject3D(root: Object3D): void {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();

  root.traverse((obj) => {
    const geo = (obj as { geometry?: unknown }).geometry;
    if (geo instanceof BufferGeometry) geometries.add(geo);

    const rawMat = (obj as { material?: unknown }).material;
    const list = Array.isArray(rawMat) ? rawMat : rawMat ? [rawMat] : [];
    for (const mat of list) {
      if (!(mat instanceof Material)) continue;
      materials.add(mat);
      const record = mat as unknown as Record<string, unknown>;
      for (const key of TEXTURE_KEYS) {
        const tex = record[key];
        if (tex instanceof Texture && tex.userData?.shared !== true) {
          textures.add(tex);
        }
      }
    }
  });

  for (const tex of textures) tex.dispose();
  for (const mat of materials) mat.dispose();
  for (const geo of geometries) geo.dispose();
}
