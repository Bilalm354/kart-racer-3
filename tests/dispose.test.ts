import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Texture } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { disposeObject3D } from '../src/render/dispose';

describe('disposeObject3D', () => {
  it('disposes nested geometries, materials, and non-shared textures once', () => {
    const root = new Group();
    const child = new Group();
    const sharedGeo = new BoxGeometry(1, 1, 1);
    const ownedTex = new Texture();
    const sharedTex = new Texture();
    sharedTex.userData.shared = true;

    const sharedMat = new MeshStandardMaterial({ map: ownedTex, roughnessMap: sharedTex });
    const meshA = new Mesh(sharedGeo, sharedMat);
    const meshB = new Mesh(sharedGeo, sharedMat);
    const extraGeo = new BoxGeometry(2, 2, 2);
    const extraMat = new MeshStandardMaterial({ alphaMap: sharedTex });
    const meshC = new Mesh(extraGeo, extraMat);

    child.add(meshA, meshB);
    root.add(child, meshC);

    const geoSpy = vi.spyOn(sharedGeo, 'dispose');
    const extraGeoSpy = vi.spyOn(extraGeo, 'dispose');
    const matSpy = vi.spyOn(sharedMat, 'dispose');
    const extraMatSpy = vi.spyOn(extraMat, 'dispose');
    const ownedTexSpy = vi.spyOn(ownedTex, 'dispose');
    const sharedTexSpy = vi.spyOn(sharedTex, 'dispose');

    disposeObject3D(root);

    expect(geoSpy).toHaveBeenCalledTimes(1);
    expect(extraGeoSpy).toHaveBeenCalledTimes(1);
    expect(matSpy).toHaveBeenCalledTimes(1);
    expect(extraMatSpy).toHaveBeenCalledTimes(1);
    expect(ownedTexSpy).toHaveBeenCalledTimes(1);
    expect(sharedTexSpy).not.toHaveBeenCalled();
  });
});
