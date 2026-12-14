export const DEFAULT_REPOS = [
  '/Users/peng/Desktop/Project/software-factory',
  '/Users/peng/Desktop/Project/software-factory-simba',
  '/Users/peng/Desktop/Project/software-factory_classification-management',
  '/Users/peng/Desktop/Project/software-factory_efficiency-UnitTestWeaver',
]

export function initialData() {
  return {
    webhook: '', webhookMasked: '', prompt: '', repositories: [], authors: [],
    schedule: { enabled: false, mode: 'daily', deadline: '17:30', askAheadMinutes: 30 },
    nextRunAt: null, deadlineAt: null, draftReady: false, sentDate: null,
  }
}

export function configBody(data) {
  const { webhook, prompt, repositories, authors, schedule } = data
  return { webhook, prompt, repositories, authors, schedule }
}

export function formatPreview(result) {
  const stats = (result.repositories || []).map((repo) =>
    (repo.name || '?') + '：' + ((repo.commits || []).length) + ' 条' + (repo.error ? '（' + repo.error + '）' : '')
  ).join('\n')
  return (result.text || '').trim() + (stats ? '\n\n——\n' + stats : '')
}
