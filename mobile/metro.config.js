// SOURCING: expo/metro-config getDefaultConfig (SDK 58), Metro `watchFolders`, `resolver.nodeModulesPaths`
// and `resolver.resolveRequest` (the `{type: 'empty'}` resolution, https://metrobundler.dev/docs/resolution)
//
// Theo's core is not copied into the app. It is the web client's own source at
// the repository root (src/lib/face, with the liveness type it reads from
// src/lib/kit), and the app's one door to it is src/features/theo/core.ts.
// Metro only reads files under the project root unless told about others.
const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
const root = path.resolve(__dirname, '..')

config.watchFolders = [path.join(root, 'src/lib/face'), path.join(root, 'src/lib/kit')]
// Those files import nothing from node_modules; if one ever does, it resolves from the app's.
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')]

// The SDK's generated file-upload helpers (0.6.0-alpha.18 and later) reach for Node's `fs` and
// `stream` with dynamic imports, only for an upload given as a filesystem path or a Node stream,
// and throw "File path uploads are not supported in this environment" when `fs` is missing. The
// phone never uploads either way. Only those imports, from that package, resolve to an empty
// module; anything else asking for a Node built-in still fails the bundle.
const sdkPackage = `${path.sep}node_modules${path.sep}@theoremharness${path.sep}sdk${path.sep}`
const sdkNodeOnly = new Set(['fs', 'node:fs', 'stream', 'node:stream'])
const resolveDefault = config.resolver.resolveRequest
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (sdkNodeOnly.has(moduleName) && context.originModulePath.includes(sdkPackage)) return { type: 'empty' }
  return (resolveDefault ?? context.resolveRequest)(context, moduleName, platform)
}

module.exports = config
