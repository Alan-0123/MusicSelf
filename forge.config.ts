import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerDMG } from '@electron-forge/maker-dmg';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { AutoUnpackNativesPlugin } from '@electron-forge/plugin-auto-unpack-natives';
import { WebpackPlugin } from '@electron-forge/plugin-webpack';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

import { mainConfig } from './config/webpack.main.config';
import { rendererConfig } from './config/webpack.renderer.config';
import { preloadConfig } from './config/webpack.preload.config';

/**
 * webpack 不打包、运行时 require 的依赖（不能交给 externals 插件：它要解析 <包名>/package.json，被这些包的 exports 拒绝）。
 * platforms 为空表示所有平台都需要。
 */
const RUNTIME_PACKAGES: { name: string; platforms?: string[] }[] = [
    { name: 'taglib-wasm' },
    // 只有 Windows 的任务栏缩略图和原生托盘菜单用到
    { name: 'sharp', platforms: ['win32'] },
];

/** 按 Node 的 node_modules 查找顺序找包根目录，不经过 exports（部分包的 exports 不含 "." 或 package.json） */
function findPackageRoot(name: string, fromDir: string): string | null {
    for (let dir = fromDir; ; dir = path.dirname(dir)) {
        const candidate = path.join(dir, 'node_modules', name);
        if (fs.existsSync(path.join(candidate, 'package.json'))) return fs.realpathSync(candidate);
        if (path.dirname(dir) === dir) return null;
    }
}

/** 把依赖包及其运行时依赖复制到打包目录的 node_modules；可选依赖只复制当前平台已安装的 */
function copyPackageWithDeps(
    name: string,
    fromDir: string,
    nodeModulesDir: string,
    optional = false,
): void {
    const root = findPackageRoot(name, fromDir);
    if (!root) {
        if (optional) return;
        throw new Error(`Cannot find package ${name} from ${fromDir}`);
    }
    const {
        version,
        dependencies = {},
        optionalDependencies = {},
    } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const dest = path.join(nodeModulesDir, name);
    const destPackageJson = path.join(dest, 'package.json');
    if (fs.existsSync(destPackageJson)) {
        const existing = JSON.parse(fs.readFileSync(destPackageJson, 'utf8')).version;
        if (existing === version) return;
        throw new Error(
            `${name}@${existing} is already in the package, but ${version} is required`,
        );
    }
    // 打包器的过滤会留下不含文件的空目录
    fs.rmSync(dest, { recursive: true, force: true });
    fs.cpSync(root, dest, { recursive: true, dereference: true });
    for (const dep of Object.keys(dependencies)) copyPackageWithDeps(dep, root, nodeModulesDir);
    for (const dep of Object.keys(optionalDependencies))
        copyPackageWithDeps(dep, root, nodeModulesDir, true);
}

/** deb / rpm 共用的包信息与桌面启动项 */
const LINUX_PACKAGE_OPTIONS = {
    bin: 'MusicSelf',
    genericName: 'Music Player',
    description: 'A local music player',
    productDescription: 'MusicSelf 是一个本地自用的音乐播放器。A local music player.',
    categories: ['AudioVideo', 'Audio'] as ('AudioVideo' | 'Audio')[],
    mimeType: [
        'x-scheme-handler/musicfree',
        'audio/mpeg',
        'audio/mp4',
        'audio/flac',
        'audio/x-flac',
        'audio/wav',
        'audio/x-wav',
        'audio/ogg',
        'audio/aac',
        'audio/x-ms-wma',
        'audio/x-ape',
        'audio/opus',
    ],
    desktopTemplate: path.resolve(__dirname, 'release/linux/desktop.ejs'),
    icon: path.resolve(__dirname, 'release/linux/icon.png'),
    homepage: 'https://musicfree.catcat.work',
};

/** 删除目录下所有不满足 keep 的文件，以及删完后变空的目录（含 dir 本身） */
function removeAllExcept(dir: string, keep: (file: string) => boolean): void {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) removeAllExcept(full, keep);
        else if (!keep(full)) fs.rmSync(full);
    }
    if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
}

/** Inno Setup 6 的编译器（装好后固定在这两个位置之一） */
const ISCC_CANDIDATES = [
    'C:/Program Files (x86)/Inno Setup 6/ISCC.exe',
    'C:/Program Files/Inno Setup 6/ISCC.exe',
];

/**
 * 用 Inno Setup 生成「有向导、可选安装路径」的安装包，输出到 dist。
 *
 * Squirrel 那个安装包是无界面的（当场装到 %LOCALAPPDATA% 并启动），
 * 需要传统向导时用这个。没装 Inno Setup 时只警告、不阻塞打包。
 */
function buildInnoInstaller(version: string): void {
    const iscc = ISCC_CANDIDATES.find((candidate) => fs.existsSync(candidate));
    if (!iscc) {
        console.warn('[make] 未找到 Inno Setup 6 的 ISCC.exe，跳过向导安装包');
        return;
    }

    const distDir = path.resolve(__dirname, 'dist');
    fs.mkdirSync(distDir, { recursive: true });

    try {
        execFileSync(
            iscc,
            [
                '/Qp',
                `/DMyAppVersion=${version}`,
                `/DMyOutputDir=${distDir}`,
                path.resolve(__dirname, 'release/build-windows.iss'),
            ],
            { stdio: 'inherit' },
        );
        console.log(
            `[make] 向导安装包：${path.join(distDir, `MusicSelf-${version}-win-x64-setup.exe`)}`,
        );
    } catch (error) {
        console.error('[make] Inno Setup 编译失败', error instanceof Error ? error.message : error);
        throw error;
    }
}

const config: ForgeConfig = {
    packagerConfig: {
        asar: {
            unpack: '**/node_modules/{sharp,@img}/**/*',
        },
        // 只打包 webpack 产物（与 webpack 插件的默认规则一致），额外排除本地 pnpm store：
        // store 是安装缓存，不属于应用内容，放进去会让包体积翻倍、复制耗时很久
        ignore: (file: string) => {
            if (!file) return false;
            if (file === '/.pnpm-store' || file.startsWith('/.pnpm-store/')) return true;
            return !/^[/\\]\.webpack($|[/\\]).*$/.test(file);
        },
        appBundleId: 'local.musicself.desktop',
        icon: path.resolve(__dirname, 'res/logo'),
        executableName: 'MusicSelf',
        // Windows 版本信息：Squirrel 用这里的 CompanyName 决定开始菜单目录名，
        // 不显式指定的话会回退成 package.json 里的上游作者名
        win32metadata: {
            CompanyName: 'MusicSelf',
            ProductName: 'MusicSelf',
            FileDescription: 'MusicSelf 本地音乐播放器',
            InternalName: 'MusicSelf',
            OriginalFilename: 'MusicSelf.exe',
        },
        extraResource: [path.resolve(__dirname, 'res')],
        protocols: [
            {
                name: 'MusicSelf',
                schemes: ['musicfree'],
            },
        ],
        // macOS：出现在音频文件的「打开方式」中，不成为默认打开程序
        extendInfo: {
            CFBundleDocumentTypes: [
                {
                    CFBundleTypeName: 'Audio',
                    CFBundleTypeRole: 'Viewer',
                    LSHandlerRank: 'Alternate',
                    LSItemContentTypes: ['public.audio'],
                },
            ],
        },
    },
    // better-sqlite3 13 自带 NAPI 预编译二进制（node_modules/better-sqlite3/prebuilds），
    // 无需 node-gyp 重编译；本地自用版跳过 electron-rebuild，避免依赖本机 MSVC 工具链。
    rebuildConfig: {
        onlyModules: [],
    },
    hooks: {
        packageAfterCopy: async (_forgeConfig, buildPath, _electronVersion, platform) => {
            const nodeModulesDir = path.join(buildPath, 'node_modules');
            fs.mkdirSync(nodeModulesDir, { recursive: true });
            for (const { name, platforms } of RUNTIME_PACKAGES) {
                if (platforms && !platforms.includes(platform)) continue;
                copyPackageWithDeps(name, __dirname, nodeModulesDir);
            }
        },
        packageAfterPrune: async (_forgeConfig, buildPath, _electronVersion, platform, arch) => {
            const sqliteDir = path.join(buildPath, 'node_modules', 'better-sqlite3');
            if (!fs.existsSync(sqliteDir)) return;
            // 运行时只加载 lib 和编译好的 .node，SQLite 源码与编译配置不需要
            for (const name of ['deps', 'src', 'binding.gyp']) {
                fs.rmSync(path.join(sqliteDir, name), { recursive: true, force: true });
            }
            // build 里只保留编译出的 .node（Win7 版用的 12.x 从 build/Release 加载）
            removeAllExcept(path.join(sqliteDir, 'build'), (file) => file.endsWith('.node'));
            // 自带全部平台的预编译二进制，只保留目标平台的（Linux 另留 musl 版）
            const prebuilds = path.join(sqliteDir, 'prebuilds');
            const keep = new Set([`${platform}-${arch}.node`]);
            if (platform === 'linux') keep.add(`linuxmusl-${arch}.node`);
            removeAllExcept(prebuilds, (file) => keep.has(path.basename(file)));
        },
        /**
         * macOS：fuses 插件在打包器写入应用 Info.plist 之前就做了 ad-hoc 签名，
         * 最终 .app 的签名因此失效，arm64 上下载后会被系统判定为「已损坏」。
         * 打包完成后重新 ad-hoc 签名；配置了正式签名（osxSign）时不处理。
         */
        // Windows：另出一份 Inno Setup 的向导安装包（带安装路径选择），放在 dist 下分发
        postMake: async (_forgeConfig, makeResults) => {
            const result = makeResults[0];
            if (!result || result.platform !== 'win32') return;
            buildInnoInstaller(result.packageJSON.version);
        },
        postPackage: async (forgeConfig, { platform, outputPaths }) => {
            if (platform !== 'darwin' || forgeConfig.packagerConfig.osxSign) return;
            for (const dir of outputPaths) {
                for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.app'))) {
                    execFileSync('codesign', [
                        '--force',
                        '--deep',
                        '--sign',
                        '-',
                        path.join(dir, name),
                    ]);
                }
            }
        },
    },
    makers: [
        // Windows 安装版：生成 Setup.exe（安装到 %LOCALAPPDATA%\MusicSelf，带开始菜单与桌面快捷方式）
        new MakerSquirrel({
            name: 'MusicSelf',
            // 决定开始菜单里的文件夹名与控制面板里的发布者，避免出现上游作者名
            authors: 'MusicSelf',
            setupIcon: path.resolve(__dirname, 'res/logo.ico'),
            description: 'MusicSelf 本地音乐播放器',
            noMsi: true,
        }),
        // 窗口大小取背景图（1x）尺寸，图标位置与背景上的箭头对齐
        new MakerDMG({
            format: 'ULFO',
            background: path.resolve(__dirname, 'release/dmg/background.png'),
            icon: path.resolve(__dirname, 'res/logo.icns'),
            iconSize: 128,
            contents: ({ appPath }) => [
                { x: 180, y: 205, type: 'file', path: appPath },
                { x: 480, y: 205, type: 'link', path: '/Applications' },
            ],
        }),
        new MakerDeb({ options: { ...LINUX_PACKAGE_OPTIONS, section: 'sound' } }),
        new MakerRpm({ options: { ...LINUX_PACKAGE_OPTIONS, group: 'Applications/Multimedia' } }),
    ],
    plugins: [
        new AutoUnpackNativesPlugin({}),
        new WebpackPlugin({
            devContentSecurityPolicy:
                "default-src * self blob: data: gap: file:; style-src * self 'unsafe-inline' blob: data: gap: file:; script-src * 'self' 'unsafe-eval' 'unsafe-inline' blob: data: gap: file:; object-src * 'self' blob: data: gap:; img-src * self 'unsafe-inline' blob: data: gap: file:; connect-src self * 'unsafe-inline' blob: data: gap:; frame-src * self blob: data: gap:;",
            mainConfig,
            renderer: {
                config: rendererConfig,
                entryPoints: [
                    {
                        html: './src/documents/index.html',
                        js: './src/renderer/mainWindow/index.tsx',
                        name: 'main_window',
                        preload: {
                            js: './src/preload/main.ts',
                            config: preloadConfig,
                        },
                    },
                    {
                        html: './src/documents/index.html',
                        js: './src/renderer/lyricWindow/index.tsx',
                        name: 'lyric_window',
                        preload: {
                            js: './src/preload/auxiliary.ts',
                            config: preloadConfig,
                        },
                    },
                    {
                        html: './src/documents/index.html',
                        js: './src/renderer/minimodeWindow/index.tsx',
                        name: 'minimode_window',
                        preload: {
                            js: './src/preload/auxiliary.ts',
                            config: preloadConfig,
                        },
                    },
                ],
            },
        }),
        // Externals plugin must be after WebpackPlugin so that
        // packagerConfig.ignore is already set as a function
        {
            name: '@timfish/forge-externals-plugin',
            config: {
                externals: ['better-sqlite3'],
                includeDeps: true,
            },
        },
        // Fuses are used to enable/disable various Electron functionality
        // at package time, before code signing the application
        new FusesPlugin({
            version: FuseVersion.V1,
            [FuseV1Options.RunAsNode]: false,
            [FuseV1Options.EnableCookieEncryption]: true,
            [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
            [FuseV1Options.EnableNodeCliInspectArguments]: false,
            [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
            [FuseV1Options.OnlyLoadAppFromAsar]: false,
        }),
    ],
};

export default config;
