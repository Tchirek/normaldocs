export function printErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('print_handoff_not_configured')) return '打印服务尚未配置。';
  if (message.includes('document_not_ready')) return '文档预览还没有准备好，稍后再试。';
  if (message.includes('print_session_failed')) return '打印会话创建失败。';
  if (message.includes('print_upload_failed')) return '文件发送失败。';
  if (message.includes('print_notify_failed')) return '打印通知失败。';
  return '发送打印任务失败，请稍后重试。';
}
