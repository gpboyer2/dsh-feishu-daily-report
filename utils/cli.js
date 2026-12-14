import { stringifyJson } from './json.js'

export function arg(name, fallback, argv = process.argv) {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}

export function emit(body, output = process.stdout) {
  output.write(stringifyJson(body))
}

export async function readStdin(input = process.stdin) {
  const chunks = []
  for await (const chunk of input) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}
