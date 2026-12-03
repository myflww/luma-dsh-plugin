# 从源码构建 Windows 桌面插件

进入本目录，使用 Node.js 24 和 PowerShell。首次安装 npm 依赖需要网络。

```powershell
npm ci
npm run build
npm test
```

编译好的前端和宿主会写入 `modules/luma-dsh-plugin/.runtime/native-desktop/`。宿主按本档已入职的伙伴向 DSH 注册原生会话预设。SDK 基线提交、桌面标准预设及其 SHA-256 见 `upstream/pins.json`。React 和 DSH 接口由运行中的桌面宿主提供。

`npm test` 包括本机宿主、兑换、办公室作息与多人导航、联系人和卡包开封测试。联系人用例使用同一固定版本的 DSH Session 和对话事件实现，可以在无需个人账号的情况下验证宿主回复、离线补记与旧对话迁移。

## 角色动作原画

动作与注册可在 [actor-poses-keys](modules/luma-dsh-plugin/art/actor-poses-keys)、[walk-keydrawings](modules/luma-dsh-plugin/art/walk-keydrawings) 和 [desk-q-keys](modules/luma-dsh-plugin/art/desk-q-keys) 对照。0.6.9 含按角色和工位分别制作的坐姿，通用美术编译器用于开发新的原稿；全量运行会覆盖部分专用注册。重建本次发行使用下节的 release 命令，它直接采用本标签中核验过的图集、索引和本版分卷。

## 还原美术并组装插件

下载[最新发行版](https://github.com/myflww/luma-dsh-plugin/releases/latest)的安装器并运行 `Get-Luma-DSH.ps1 -PrepareOnly`。将生成的完整插件目录作为静态美术来源。构建程序会检查本仓库的发布美术和清单，并生成新的独立目录。

```powershell
npm run release -- "D:\Luma-DSH\DesktopPlugin-0.6.10" "D:\Luma-Build\DesktopPlugin-0.6.11"
py -3 check-art.py "D:\Luma-Build\DesktopPlugin-0.6.11"
py -3 build-standalone.py "D:\Luma-Build\DesktopPlugin-0.6.11" "D:\Luma-Build\v0.6.11"
```

构建独立发行附件需要 Python 3.11 或更高版本。输出包括完整内容分卷、逐文件清单、带校验的安装器和 SHA256SUMS.txt。

## 目录

| 位置 | 内容 |
| --- | --- |
| `modules/luma-dsh-plugin/src/client/` | 办公室、卧室、联系、记忆、收藏和开包 |
| `modules/luma-dsh-plugin/src/shared/` | 星币账本、开包凭据、角色与空间权益 |
| `modules/luma-dsh-plugin/src/host/` | 个人记忆、协作任务、爱之屋和云办公 |
| `modules/luma-dsh-plugin/native-desktop/` | 桌面入口、工作区桥接、清单与宿主测试 |
| `modules/luma-dsh-plugin/cloud-office/` | 可部署的远程工作服务 |
| `overlays/deepseek-harness/luma-full/` | 本插件依赖的完整 Luma 渲染、作息、卡池和原版兑换规则 |
| `upstream/` | 固定版本的最小 DSH 构建依赖、标准预设及许可文件 |

### 校验美术资源

在 Python 3.11+ 中安装 Pillow，然后运行 `python check-art.py <完整插件目录>`。这会按 SHA-256 校验静态清单，解码独立及内嵌图片，并核对卡片页面、样式和 3D 模型对本地资源的引用。
