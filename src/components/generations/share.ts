export function downloadJson(value: unknown, filename: string) {
  const link = document.createElement('a')
  link.href =
    'data:application/json;charset=utf-8,' +
    encodeURIComponent(JSON.stringify(value))
  link.download = filename
  link.click()
}
