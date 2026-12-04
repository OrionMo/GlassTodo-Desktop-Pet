export const MAX_IDEA_IMAGES = 4
export const MAX_IDEA_IMAGE_DATA_LENGTH = 1_500_000

const MAX_SOURCE_BYTES = 15 * 1024 * 1024
const MAX_COMPRESSED_BYTES = 210 * 1024

export async function compressIdeaImage(file) {
  if (!file?.type?.startsWith('image/') || file.type === 'image/svg+xml') throw new Error('请选择 JPG、PNG 或 WebP 图片')
  if (file.size > MAX_SOURCE_BYTES) throw new Error('原图不能超过 15 MB')

  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('无法读取这张图片')

    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) throw new Error('当前设备无法处理图片')
    let longestSide = Math.min(1100, Math.max(image.naturalWidth, image.naturalHeight))
    while (longestSide > 0) {
      const scale = longestSide / Math.max(image.naturalWidth, image.naturalHeight)
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
      context.fillStyle = '#fff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      for (const quality of [0.82, 0.68, 0.54]) {
        const dataUrl = canvas.toDataURL('image/jpeg', quality)
        if (dataUrl.length <= Math.ceil(MAX_COMPRESSED_BYTES * 4 / 3) + 32) return dataUrl
      }
      if (longestSide <= 420) break
      longestSide = Math.max(420, Math.round(longestSide * 0.78))
    }
    throw new Error('图片压缩后仍然太大，请换一张')
  } catch (error) {
    if (error instanceof Error && error.message !== 'The source image cannot be decoded.') throw error
    throw new Error('无法读取这张图片，请换用 JPG、PNG 或 WebP')
  } finally {
    URL.revokeObjectURL(url)
  }
}
