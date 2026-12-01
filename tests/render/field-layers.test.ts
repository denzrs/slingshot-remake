import { afterEach, describe, expect, it, vi } from 'vitest';
import { drawFieldLayers, fieldLayers, registerFieldLayer, unregisterFieldLayer, type FieldScene } from '../../src/render/field-layers';

const ctx = () => {
  const calls: string[] = [];
  return { calls, ctx: { save: () => calls.push('save'), restore: () => calls.push('restore') } as unknown as CanvasRenderingContext2D };
};
const scene = { world: {}, time: 1 } as unknown as FieldScene;

afterEach(() => {
  for (const id of ['layer-a', 'layer-b', 'broken-layer']) unregisterFieldLayer(id);
  vi.restoreAllMocks();
});

describe('field layers', () => {
  it('are none until somebody adds one', () => {
    expect(fieldLayers()).toHaveLength(0);
  });

  it('are drawn in the order they were added, each between a save and a restore', () => {
    const { ctx: c, calls } = ctx();
    registerFieldLayer({ id: 'layer-a', draw: () => void calls.push('a') });
    registerFieldLayer({ id: 'layer-b', draw: () => void calls.push('b') });
    drawFieldLayers(c, scene);
    expect(calls).toEqual(['save', 'a', 'restore', 'save', 'b', 'restore']);
  });

  it('are given the world and the clock', () => {
    const { ctx: c } = ctx();
    const draw = vi.fn();
    registerFieldLayer({ id: 'layer-a', draw });
    drawFieldLayers(c, scene);
    expect(draw).toHaveBeenCalledWith(c, scene);
  });

  it('refuse a name that is not well formed or taken, and can be taken away', () => {
    expect(registerFieldLayer({ id: 'Not Well', draw: () => undefined })).toBe(false);
    expect(registerFieldLayer({ id: 'layer-a', draw: () => undefined })).toBe(true);
    expect(registerFieldLayer({ id: 'layer-a', draw: () => undefined })).toBe(false);
    expect(unregisterFieldLayer('layer-a')).toBe(true);
    expect(unregisterFieldLayer('layer-a')).toBe(false);
  });

  it('leave a layer that throws out after naming it once, and the frame still comes out', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { ctx: c, calls } = ctx();
    registerFieldLayer({ id: 'broken-layer', draw: () => { throw new Error('boom'); } });
    registerFieldLayer({ id: 'layer-b', draw: () => void calls.push('b') });
    drawFieldLayers(c, scene);
    drawFieldLayers(c, scene);
    expect(error).toHaveBeenCalledTimes(1);
    expect(calls.filter((call) => call === 'b')).toHaveLength(2);
    expect(calls.filter((call) => call === 'save')).toHaveLength(calls.filter((call) => call === 'restore').length);
  });
});
