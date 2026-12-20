function labelFor(id, cards) {
  const card = Array.isArray(cards) ? cards.find(item => item.id === id) : undefined
  return card === undefined ? String(id) : `${card.title}（${id}）`
}

export function errorText(error, cards = []) {
  const code = error?.code
  const message = typeof error?.message === 'string' ? error.message : ''
  const details = error?.details
  if (code === 'ACTIVE_CHILDREN' && Array.isArray(details?.children) && details.children.length > 0) {
    const names = details.children.map(child => `${child.title ?? '未命名'}（${child.id}）`).join('、')
    const archiving = /still has active subcards/i.test(message)
    return archiving ? `请先归档或移走这些子卡：${names}` : `还有 ${details.children.length} 张未完成的卡片：${names}`
  }
  if (code === 'DEPENDENCY_CONFLICT' && Array.isArray(details?.referencedBy) && details.referencedBy.length > 0) {
    return `仍被这些卡片引用，无法完成操作：${details.referencedBy.map(id => labelFor(id, cards)).join('、')}`
  }
  if (code === 'DEPENDENCY_CONFLICT' && Array.isArray(details?.blockers) && details.blockers.length > 0) {
    return `需要先恢复这些关联卡片：${details.blockers.map(id => labelFor(id, cards)).join('、')}`
  }
  const prefix = {
    REVISION_CONFLICT: '看板已被其他操作更新，已刷新，请重试',
    BOARD_CORRUPT: '看板文件有误，未写入任何更改',
    ACTIVE_CHILDREN: '还有未完成的子卡',
    DEPENDENCY_CONFLICT: '存在关联卡片，无法完成此操作',
    CARD_ARCHIVED: '卡片已归档，请先恢复',
    CYCLE: '上下级或依赖关系不能成环',
    NOT_FOUND: '找不到这张卡片，可能已被删除',
    INVALID_INPUT: '填写内容有误',
    WORKDIR_UNAVAILABLE: '无法定位当前会话的工作目录',
    NETWORK: '无法连接看板服务',
    BUSY: '上一步操作还在保存，请稍候',
  }[code]
  if (prefix !== undefined) return message === '' ? prefix : `${prefix}：${message}`
  return message === '' ? '操作失败，请重试' : message
}
