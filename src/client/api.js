import { fetchJson } from '../../utils/http.js'

const API = '/api/feishu-daily-report'

export function api(path, options) {
  return fetchJson(API + path, options)
}
