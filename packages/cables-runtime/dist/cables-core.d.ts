export interface CablesPort {
  name: string
  type: number
  direction: number
  value: unknown
  links: Array<CablesLink>
  onChange: (() => void) | null
  onTriggered: (() => void) | null
  get(): unknown
  set(value: unknown): void
  setValue(value: unknown): void
  trigger(): void
  isLinked(): boolean
  removeLinks(): void
}

export interface CablesLink {
  id: string
  portIn: CablesPort
  portOut: CablesPort
  remove(): void
}

export declare class Op {
  readonly id: string
  readonly objName: string
  opId: string
  readonly patch: Patch
  readonly portsIn: Array<CablesPort>
  readonly portsOut: Array<CablesPort>
  name: string
  uiAttribs: Record<string, unknown>
  constructor(patch: Patch, objName: string, id?: string | null)
  inFloat(name: string, defaultValue?: number): CablesPort
  inInt(name: string, defaultValue?: number): CablesPort
  inString(name: string, defaultValue?: string): CablesPort
  inBool(name: string, defaultValue?: boolean): CablesPort
  inArray(name: string, defaultValue?: Array<unknown>): CablesPort
  inObject(name: string, defaultValue?: Record<string, unknown> | null): CablesPort
  inTrigger(name: string): CablesPort
  inTriggerButton(name: string): CablesPort
  outNumber(name: string, defaultValue?: number): CablesPort
  outString(name: string, defaultValue?: string): CablesPort
  outBoolNum(name: string, defaultValue?: boolean): CablesPort
  outArray(name: string, defaultValue?: Array<unknown>): CablesPort
  outObject(name: string, defaultValue?: Record<string, unknown> | null): CablesPort
  outTrigger(name: string): CablesPort
  getPortByName(name: string): CablesPort | null
  getPort(name: string): CablesPort | null
  setUiError(id: string, message: string | null, level?: number): void
  setEnabled(enabled: boolean): void
  onDelete: (() => void) | null
}

export interface SerializedCablesPatch {
  name?: string
  ops: Array<{
    id: string
    opId?: string
    objName?: string
    portsIn?: Array<{ name: string; value?: unknown; links?: Array<{ portIn: string; portOut: string; objIn: string; objOut: string }> }>
    portsOut?: Array<{ name: string; links?: Array<{ portIn: string; portOut: string; objIn: string; objOut: string }> }>
    uiAttribs?: Record<string, unknown>
    [key: string]: unknown
  }>
  [key: string]: unknown
}

export declare class Patch {
  readonly ops: Array<Op>
  readonly config: Record<string, unknown>
  constructor(config?: Record<string, unknown>)
  addOp(
    opIdentifier: string,
    uiAttribs?: Record<string, unknown>,
    id?: string | null,
    fromDeserialize?: boolean,
    opName?: string | null,
    opAttribs?: Record<string, unknown>,
  ): Op | null
  deleteOp(opId: string): void
  getOpById(id: string): Op | null
  getOpsByObjName(objName: string): Array<Op>
  link(op1: Op, port1Name: string, op2: Op, port2Name: string): CablesLink | null
  serialize(options?: { asObject?: boolean }): SerializedCablesPatch | string
  deSerialize(
    obj: SerializedCablesPatch | string,
    options?: { genIds?: boolean; createRef?: boolean },
  ): void
  setVariable(name: string, value: unknown): void
  getVar(name: string): { getValue(): unknown; setValue(v: unknown): void; on(ev: string, fn: (v: unknown) => void): string; off(id: string): void } | undefined
  pause(): void
  resume(): void
  isPlaying(): boolean
  dispose(): void
  on(eventName: string, cb: (...args: Array<unknown>) => void): string
  off(listenerParam: unknown): void
}

export interface CablesGlobal {
  OPS: Record<string, { objName: string; f: new (patch: Patch, objName: string, id?: string | null, opId?: string) => Op }>
  Patch: typeof Patch
  Op: typeof Op
  CONSTANTS: Record<string, unknown>
  EMBED: Record<string, unknown>
  [key: string]: unknown
}

export declare const CABLES: CablesGlobal
export default CABLES
