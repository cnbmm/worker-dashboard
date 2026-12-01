// CloudBase 静态托管部署脚本（CI 内运行）
// 用法：node scripts/ci-deploy.js <distDir> <envId>
// 凭证从环境变量读取（secret yml 注入）：TENCENTCLOUD_SECRETID / TENCENTCLOUD_SECRETKEY
const path = require('path');

async function main() {
  const distDir = process.argv[2] || 'dist';
  const envId = process.argv[3] || 'mochi-d7givmyljc62b4c53';
  const secretId = process.env.TENCENTCLOUD_SECRETID;
  const secretKey = process.env.TENCENTCLOUD_SECRETKEY;
  if (!secretId || !secretKey) {
    console.error('!! 缺少 TENCENTCLOUD_SECRETID / TENCENTCLOUD_SECRETKEY 环境变量');
    process.exit(1);
  }
  // 延迟 require：依赖由 CI 阶段安装
  const CloudBase = require('@cloudbase/manager-node');
  const manager = new CloudBase({
    secretId,
    secretKey,
    envId,
    proxy: process.env.HTTPS_PROXY || undefined,
  });

  const abs = path.resolve(distDir);
  console.log(`上传 ${abs} -> 环境 ${envId} 静态托管...`);
  try {
    // 新版签名：hosting.uploadFiles({ localPath, path })
    const result = await manager.hosting.uploadFiles({
      localPath: abs,
      cloudPath: '/',
    });
    const list = Array.isArray(result) ? result : (result && result.successList) || result || [];
    console.log(`上传完成，文件数: ${Array.isArray(list) ? list.length : 'ok'}`);
  } catch (e) {
    // 兼容旧签名：uploadFiles(localPath, path)
    if (String(e && e.message).includes('uploadFiles')) {
      await manager.hosting.uploadFiles(abs, '/');
      console.log('上传完成（旧签名）');
    } else {
      throw e;
    }
  }
  console.log('DEPLOY_OK');
}

main().catch((e) => {
  console.error('DEPLOY_FAIL:', (e && e.message) || e);
  process.exit(1);
});
