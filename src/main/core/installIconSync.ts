/**
 * installIconSync — 同步安装版在「设置 → 应用」里显示的图标
 *
 * Windows 的已安装应用列表读的是安装根目录下的 app.ico（Squirrel 写入）。
 * 打包器没配置 iconUrl 时，Squirrel 会下载 Electron 默认图标写进去，
 * 于是列表里显示原子图标而不是应用自己的图标。
 *
 * 这里把随包携带的 logo.ico 覆盖到 app.ico：内容相同就跳过。
 * 安装/升级完成时 Squirrel 会顺带启动应用，而它写 app.ico 可能发生在应用 ready 之后，
 * 所以除了启动时立即对齐，后面再补几次，确保最终留下的是应用图标。
 * 绿色版没有 app.ico，自然跳过；写入失败（无权限等）不影响运行。
 */

import fs from 'fs';
import path from 'path';
import { app } from 'electron';

/** 启动后的补写时机：覆盖 Squirrel 在应用启动之后才落盘 app.ico 的情况 */
const RETRY_DELAYS_MS = [3_000, 8_000, 15_000];

function syncOnce(): void {
    // 安装版 exe 位于 <安装根>\app-<版本>\MusicSelf.exe，app.ico 在安装根目录
    const exeDir = path.dirname(app.getPath('exe'));
    const installRoot = path.dirname(exeDir);
    const target = path.join(installRoot, 'app.ico');

    // 文件不存在说明不是 Squirrel 安装（例如绿色版），不处理
    if (!fs.existsSync(target)) return;

    const source = path.resolve(globalContext.appPath.res, 'logo.ico');

    try {
        const sourceBytes = fs.readFileSync(source);
        if (fs.readFileSync(target).equals(sourceBytes)) return;
        fs.writeFileSync(target, sourceBytes);
    } catch {
        // 权限不足或被占用：忽略，下次启动再试
    }
}

export function syncInstalledAppIcon(): void {
    if (process.platform !== 'win32' || !app.isPackaged) return;

    syncOnce();
    for (const delay of RETRY_DELAYS_MS) {
        const timer = setTimeout(syncOnce, delay);
        timer.unref?.();
    }
}
