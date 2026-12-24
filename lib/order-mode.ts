/** 未明确启用正式模式时均按测试处理；本机和预览地址始终是测试。 */
export function isTestMode(origin: string, configuredMode?: string): boolean {
  if (configuredMode !== 'live') return true;
  const url = new URL(origin);
  const host = url.hostname.toLowerCase();
  return url.protocol !== 'https:' || host === 'localhost' || host === '[::1]' || host.endsWith('.localhost') || host.endsWith('.local')
    || /^(?:0\.|10\.|127\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host)
    || (host.endsWith('.netlify.app') && host.includes('--'));
}
