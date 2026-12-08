export const DEADLINE_ATTACHMENT_BUCKET = 'ddl-attachments'
export const MAX_DEADLINE_LINKS = 10
export const MAX_DEADLINE_FILES = 5
export const MAX_DEADLINE_FILE_BYTES = 5 * 1024 * 1024
export const MAX_DEADLINE_IMAGES = 4
export const MAX_DEADLINE_DESCRIPTION_LENGTH = 5000

const fileTypes = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}

export function normalizeDeadlineUrl(value) {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw || raw.length > 2048) return null
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(raw) ? raw : `https://${raw}`)
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) return null
    return url.href
  } catch {
    return null
  }
}

export function normalizeDeadlineLinks(links) {
  if (!Array.isArray(links)) return []
  const seen = new Set()
  return links.slice(0, MAX_DEADLINE_LINKS).flatMap((link) => {
    const url = normalizeDeadlineUrl(link?.url)
    if (!url || seen.has(url)) return []
    seen.add(url)
    return [{ id: typeof link.id === 'string' && link.id ? link.id : url, url, label: typeof link.label === 'string' ? link.label.trim().slice(0, 80) : '' }]
  })
}

export function deadlineLinkLabel(link) {
  if (link?.label) return link.label
  try { return new URL(link.url).hostname }
  catch { return '打开链接' }
}

export function validateDeadlineFile(file) {
  const extension = typeof file?.name === 'string' ? file.name.split('.').pop()?.toLowerCase() : ''
  const contentType = fileTypes[extension]
  if (!contentType) throw new Error('仅支持 PDF、Word（DOC/DOCX）文件')
  if (!Number.isFinite(file.size) || file.size <= 0) throw new Error('不能上传空文件')
  if (file.size > MAX_DEADLINE_FILE_BYTES) throw new Error('单个附件不能超过 5 MB')
  return { extension, contentType }
}

export function normalizeDeadlineFiles(files) {
  if (!Array.isArray(files)) return []
  return files.slice(0, MAX_DEADLINE_FILES).filter((file) => file && typeof file.id === 'string' && typeof file.path === 'string' && typeof file.name === 'string' && /^[a-z\d-]+\/[a-z\d-]+\.(?:pdf|doc|docx)$/i.test(file.path)).map((file) => ({
    id: file.id,
    path: file.path,
    name: file.name.slice(0, 180),
    size: Number.isFinite(file.size) ? file.size : 0,
    type: typeof file.type === 'string' ? file.type : '',
  }))
}

export function normalizeDeadlineImages(images) {
  if (!Array.isArray(images)) return []
  return images.slice(0, MAX_DEADLINE_IMAGES).filter((image) => image && typeof image.id === 'string' && typeof image.path === 'string' && typeof image.name === 'string' && /^[a-z\d-]+\/[a-z\d-]+\.jpg$/i.test(image.path)).map((image) => ({
    id: image.id,
    path: image.path,
    name: image.name.slice(0, 180),
    size: Number.isFinite(image.size) ? image.size : 0,
    type: 'image/jpeg',
  }))
}

export function jpegDataUrlToBlob(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/jpeg;base64,')) throw new Error('图片处理失败，请重新添加')
  const bytes = Uint8Array.from(atob(dataUrl.slice('data:image/jpeg;base64,'.length)), (character) => character.charCodeAt(0))
  return new Blob([bytes], { type: 'image/jpeg' })
}

export async function uploadDeadlineFile(client, userId, file) {
  if (!client || !userId) throw new Error('请先登录云同步账号')
  const { extension, contentType } = validateDeadlineFile(file)
  const id = crypto.randomUUID()
  const path = `${userId}/${id}.${extension}`
  const { error } = await client.storage.from(DEADLINE_ATTACHMENT_BUCKET).upload(path, file, { contentType, upsert: false })
  if (error) throw new Error(error.message?.includes('Bucket not found') ? '云端附件存储尚未启用' : `上传失败：${error.message}`)
  return { id, path, name: file.name, size: file.size, type: contentType }
}

export async function uploadDeadlineImage(client, userId, image) {
  if (!client || !userId) throw new Error('请先登录云同步账号')
  if (!(image?.blob instanceof Blob) || image.blob.type !== 'image/jpeg' || image.blob.size <= 0 || image.blob.size > MAX_DEADLINE_FILE_BYTES) throw new Error('图片处理失败，请重新添加')
  const id = crypto.randomUUID()
  const path = `${userId}/${id}.jpg`
  const { error } = await client.storage.from(DEADLINE_ATTACHMENT_BUCKET).upload(path, image.blob, { contentType: 'image/jpeg', upsert: false })
  if (error) throw new Error(error.message?.toLowerCase().includes('mime type') ? '云端附件区尚未启用图片，请先更新存储设置' : `图片上传失败：${error.message}`)
  return { id, path, name: image.name || '图片.jpg', size: image.blob.size, type: 'image/jpeg' }
}
