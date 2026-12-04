// SOURCING: none — native supported-language grammar registry for the Ratzilla workbench editor (replaces Theia `theorem-grammars.ts` and VS Code TextMate bundles, IDE-034).

export interface LanguageGrammarSpec {
  readonly id: string
  readonly label: string
  readonly extensions: readonly string[]
  readonly filenames?: readonly string[]
  readonly tokenSource: 'lsp-semantic-tokens' | 'markdown-native' | 'host-lexical'
  readonly lspServer?: 'rust-analyzer' | 'typescript-language-server' | 'nu' | 'none'
}

export const SUPPORTED_LANGUAGE_GRAMMARS: readonly LanguageGrammarSpec[] = [
  {
    id: 'rust',
    label: 'Rust',
    extensions: ['.rs'],
    tokenSource: 'lsp-semantic-tokens',
    lspServer: 'rust-analyzer',
  },
  {
    id: 'typescript',
    label: 'TypeScript',
    extensions: ['.ts', '.mts', '.cts'],
    tokenSource: 'lsp-semantic-tokens',
    lspServer: 'typescript-language-server',
  },
  {
    id: 'typescriptreact',
    label: 'TypeScript JSX',
    extensions: ['.tsx'],
    tokenSource: 'lsp-semantic-tokens',
    lspServer: 'typescript-language-server',
  },
  {
    id: 'javascript',
    label: 'JavaScript',
    extensions: ['.js', '.mjs', '.cjs'],
    tokenSource: 'lsp-semantic-tokens',
    lspServer: 'typescript-language-server',
  },
  {
    id: 'javascriptreact',
    label: 'JavaScript JSX',
    extensions: ['.jsx'],
    tokenSource: 'lsp-semantic-tokens',
    lspServer: 'typescript-language-server',
  },
  {
    id: 'nushell',
    label: 'Nushell',
    extensions: ['.nu'],
    tokenSource: 'lsp-semantic-tokens',
    lspServer: 'nu',
  },
  {
    id: 'markdown',
    label: 'Markdown',
    extensions: ['.md', '.markdown', '.mdx'],
    tokenSource: 'markdown-native',
    lspServer: 'none',
  },
  {
    id: 'json',
    label: 'JSON',
    extensions: ['.json', '.jsonc'],
    tokenSource: 'host-lexical',
    lspServer: 'none',
  },
  {
    id: 'toml',
    label: 'TOML',
    extensions: ['.toml'],
    filenames: ['Cargo.lock'],
    tokenSource: 'host-lexical',
    lspServer: 'none',
  },
  {
    id: 'yaml',
    label: 'YAML',
    extensions: ['.yml', '.yaml'],
    tokenSource: 'host-lexical',
    lspServer: 'none',
  },
  {
    id: 'shellscript',
    label: 'Shell Script',
    extensions: ['.sh', '.bash', '.zsh'],
    filenames: ['.zshrc', '.bashrc'],
    tokenSource: 'host-lexical',
    lspServer: 'none',
  },
  {
    id: 'html',
    label: 'HTML',
    extensions: ['.html', '.htm'],
    tokenSource: 'host-lexical',
    lspServer: 'none',
  },
  {
    id: 'css',
    label: 'CSS',
    extensions: ['.css'],
    tokenSource: 'host-lexical',
    lspServer: 'none',
  },
  {
    id: 'python',
    label: 'Python',
    extensions: ['.py'],
    tokenSource: 'host-lexical',
    lspServer: 'none',
  },
] as const

export function resolveLanguageGrammar(
  resourcePath: string,
): LanguageGrammarSpec | undefined {
  const base = resourcePath.split('/').pop() ?? resourcePath
  const lowerBase = base.toLowerCase()
  for (const spec of SUPPORTED_LANGUAGE_GRAMMARS) {
    if (spec.filenames?.some((name) => name.toLowerCase() === lowerBase)) {
      return spec
    }
  }
  for (const spec of SUPPORTED_LANGUAGE_GRAMMARS) {
    if (spec.extensions.some((ext) => lowerBase.endsWith(ext))) {
      return spec
    }
  }
  return undefined
}
