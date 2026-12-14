export const DEFAULT_REPOS = [
  '/Users/peng/Desktop/Project/software-factory',
  '/Users/peng/Desktop/Project/software-factory-simba',
  '/Users/peng/Desktop/Project/software-factory_classification-management',
  '/Users/peng/Desktop/Project/software-factory_efficiency-UnitTestWeaver',
]

export function initialData() {
  return {
    webhook: '', webhookMasked: '', prompt: '', repositories: [], authors: [],
    schedule: { enabled: true, mode: 'daily', deadline: '17:00', askAheadMinutes: 30 },
    nextRunAt: null, deadlineAt: null, draftReady: false, sentDate: null,
  }
}

export function configBody(data) {
  const { webhook, prompt, repositories, authors, schedule } = data
  return { webhook, prompt, repositories, authors, schedule }
}

/** 预览只放日报正文：提交条数是给开发者看的，不进汇报内容。 */
export function formatPreview(result) {
  return (result.text || '').trim()
}
