// SOURCING: pinned playcanvas@2.24.3 (MIT, https://github.com/playcanvas/engine).
// Host Vite/Bun builds import `playcanvas` directly from node_modules (exact 2.24.3);
// App sandbox builds receive an equivalent `runtime.ts` re-exporting from the
// pinned `playcanvas-2.24.3.min.mjs` closure via `app-library-sources.ts`.
import * as pc from 'playcanvas'

/* eslint-disable @typescript-eslint/no-explicit-any */
export const AppBase: any = pc.AppBase
export const AppOptions: any = pc.AppOptions
export const BUFFER_DYNAMIC: number = pc.BUFFER_DYNAMIC
export const BUFFER_STATIC: number = pc.BUFFER_STATIC
export const CULLFACE_NONE: number = pc.CULLFACE_NONE
export const CameraComponentSystem: any = pc.CameraComponentSystem
export const Color: any = pc.Color
export const DEVICETYPE_WEBGL2: string = pc.DEVICETYPE_WEBGL2
export const DEVICETYPE_WEBGPU: string = pc.DEVICETYPE_WEBGPU
export const Entity: any = pc.Entity
export const LightComponentSystem: any = pc.LightComponentSystem
export const Mat4: any = pc.Mat4
export const Mesh: any = pc.Mesh
export const MeshInstance: any = pc.MeshInstance
export const PRIMITIVE_LINES: number = pc.PRIMITIVE_LINES
export const PRIMITIVE_POINTS: number = pc.PRIMITIVE_POINTS
export const PRIMITIVE_TRIANGLES: number = pc.PRIMITIVE_TRIANGLES
export const PROJECTION_ORTHOGRAPHIC: number = pc.PROJECTION_ORTHOGRAPHIC
export const PROJECTION_PERSPECTIVE: number = pc.PROJECTION_PERSPECTIVE
export const Picker: any = pc.Picker
export const Quat: any = pc.Quat
export const RenderComponentSystem: any = pc.RenderComponentSystem
export const SEMANTIC_COLOR: string = pc.SEMANTIC_COLOR
export const SEMANTIC_NORMAL: string = pc.SEMANTIC_NORMAL
export const SEMANTIC_POSITION: string = pc.SEMANTIC_POSITION
export const StandardMaterial: any = pc.StandardMaterial
export const TYPE_FLOAT32: number = pc.TYPE_FLOAT32
export const Vec3: any = pc.Vec3
export const VertexBuffer: any = pc.VertexBuffer
export const VertexFormat: any = pc.VertexFormat
export const WebglGraphicsDevice: any = pc.WebglGraphicsDevice
export const WebgpuGraphicsDevice: any = pc.WebgpuGraphicsDevice
export const createGraphicsDevice: (
  canvas: HTMLCanvasElement,
  options?: Record<string, unknown>,
) => Promise<any> = pc.createGraphicsDevice as unknown as (
  canvas: HTMLCanvasElement,
  options?: Record<string, unknown>,
) => Promise<any>
export const PLAYCANVAS_VERSION: string = pc.version
