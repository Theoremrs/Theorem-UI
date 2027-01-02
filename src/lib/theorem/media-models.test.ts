import { describe, expect, test } from 'bun:test'
import { SHIPPED_MEDIA_MODELS, modelExceedsReferences } from './media-models'

const model = (id: string) =>
  SHIPPED_MEDIA_MODELS.find((entry) => entry.modelId === id)!

describe('the model list agrees with how pictures are counted', () => {
  // The engine's limit counts the original too: qwen/qwen-image-3 takes 3 in all
  // (the original and two more), and a count of pictures is compared to it as it is.
  test('qwen/qwen-image-3 takes 3 pictures in all, the original included', () => {
    expect(model('qwen/qwen-image-3').maxReferences).toBe(3)
    expect(modelExceedsReferences(model('qwen/qwen-image-3'), 3)).toBe(false)
    expect(modelExceedsReferences(model('qwen/qwen-image-3'), 4)).toBe(true)
  })
})
