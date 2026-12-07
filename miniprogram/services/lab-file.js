// 打开下载好的化验单原件：按文件头 4 个字节判断，“%PDF”用文档打开，其余按图片预览。
// 下载地址不带扩展名，临时文件也可能没有扩展名，所以不看扩展名。养殖公司地块详情和保险公司看地块共用。
const CANNOT_OPEN = '化验单暂时无法打开，请重试'
const PDF_HEAD = [0x25, 0x50, 0x44, 0x46] // %PDF
function readHead(filePath, platform) {
  return new Promise((resolve, reject) => {
    const fail = () => reject(Error(CANNOT_OPEN))
    try {
      const fs = platform && typeof platform.getFileSystemManager === 'function' ? platform.getFileSystemManager() : null
      if (!fs || typeof fs.readFile !== 'function') return fail()
      fs.readFile({ filePath, position: 0, length: 4, success: res => { try { resolve(new Uint8Array(res.data)) } catch (_) { fail() } }, fail })
    } catch (_) { fail() }
  })
}
async function openLabFile(filePath, platform = typeof wx === 'undefined' ? null : wx) {
  const head = await readHead(filePath, platform)
  const pdf = head.length >= 4 && PDF_HEAD.every((byte, index) => head[index] === byte)
  if (pdf) return new Promise((resolve, reject) => platform.openDocument({ filePath, fileType: 'pdf', showMenu: false, success: resolve, fail: () => reject(Error(CANNOT_OPEN)) }))
  return new Promise((resolve, reject) => platform.previewImage({ current: filePath, urls: [filePath], showmenu: false, success: resolve, fail: () => reject(Error('化验单图片暂时无法打开，请重试')) }))
}
module.exports = { CANNOT_OPEN, openLabFile }
