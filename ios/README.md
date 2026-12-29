# klass 0.2.0 · iPhone 和 iPad

在 Xcode 打开 `Klass.xcodeproj`。一个工程支持 iPhone 和 iPad，工程最低系统版本为 iOS / iPadOS 27.3。使用支持 27.3 的 Xcode 构建。真机调试在 Signing & Capabilities 选择自己的 Team；普通设备安装 IPA 需要有效签名。

底部「在线课堂」直接打开回放列表，登录后使用云大学堂的「我参与的」和当前学期筛选。「课程中心」打开学校的课程搜索。两个标签各自保留网页浏览状态。「设置」提供学校账号的登录和退出，以及主题、底栏液态玻璃和更多外观选项。开启液态玻璃后，可在底栏横向滑动选择标签。

回放下方的工具栏提供转录、课件、教辅和多节批量操作。右上角的下载按钮可查看进度、重试失败任务，或将文件分享至系统「文件」。可按类型和关键词查找文件。重复保存同名同内容的转录会自动跳过。若在系统「文件」中移动或删除了文件，下载面板会提示缺失。下载的录像可打开「离线复习」，按日期、节次、课名匹配 TXT 或 SRT，点击时间戳跳转。空格分隔关键词可缩小搜索范围。

离线复习会按录像记住位置。再次打开时，点「续播」接着看。点播放器下方的书签图标标记当前秒，在「重点」菜单中跳转、移除重点、分享重点时间或关闭「记住进度」。关闭时清除这份录像的续播位置，保留重点。横屏且空间足够时，录像与字幕左右并排。

「批量下载」可按周和关键词筛选。读取课时后，仍在原回放页面时可以继续下载 TXT 和 SRT，无需重读完整转录。课件提取可以只选一段时间，停止后在同一页面继续。长课教辅可以逐段生成、停止、补做未完成的段落，每段会单独请求模型，实际费用由服务商决定。

原生顶栏统一放置以下入口：

- 返回；
- 课堂首页（长按可选：课堂直录播、云大学堂原站、重新载入）；
- 录制、全屏；
- 下载，按钮上显示进度环、任务数和失败标记。

页面加载失败时显示整页提示，可以重试。下载、导出和录制完成后，底部弹出提示，可直接打开下载面板。

回放使用网站原有的播放控制。「全屏」默认完整显示画面，点「铺满屏幕」可等比填充。存在多路可独立播放的画面时，可在全屏顶部切换。二级网页从左缘右滑可交互式返回。全屏、工具页和弹层打开时，左缘右滑优先关闭当前界面。下载按照线路 1 教师、线路 2 屏幕、线路 3 学生命名。多节批量默认只勾选屏幕画面。

「课件」支持源站附件、屏幕录像提取和本机视频选择。「教辅」接受用户配置的 HTTPS 兼容 API，密钥存入系统钥匙串。课件提取和 API 生成的输出都进入 App 下载面板。原站有权限的直接视频文件使用系统后台下载。录制由 ReplayKit 处理，实际可采集到的课程声音需用真机验收。

## 维护与复测

- `Klass/Web` 是随工程提交的网页资源，可以直接从 Xcode 构建。编辑桌面扩展后，在项目根目录运行 `python3 ios/scripts/bundle.py` 同步资源。bundle.py 会把 `MobileWeb/interface.css` 和 `MobileWeb/pages.css` 追加到生成的样式末尾。`Klass/mobile.css` 和 `Klass/mobile.js` 不经过 bundle.py。移动端改版只写在这几处，重新生成时不会被覆盖。
- 页面状态：`mobile.js` 通过 `klass` handler 的 `pageState` 动作上报页面类型、标题、副标题、登录状态和空列表，原生顶栏据此显示内容。
- 网页层检查：按[根目录说明](../README.md#开发与反馈)安装 Python 和 FFmpeg 等依赖，然后在 `ios/preview` 运行 `npm ci`、`npx playwright install chromium` 和 `npm run check`。它在 Chrome 中按 iPhone 和 iPad 尺寸打开模拟课程，不连接学校站点。
- 模拟课程：fixture.py 加 `--empty` 可预览空列表，加 `--signed-out` 可预览未登录。
- `python3 ios/scripts/project.py` 重新生成 Xcode 工程。手动修改签名设置后，重新生成前请先保存这些设置。
- 发布时更新 `ios/version.json` 的版本号和构建号，重新生成工程并构建真机版，然后运行 `python3 ios/scripts/package_ipa.py "<路径>/klass.app"`。安装包会写入项目根目录的 `outputs/klass-<版本号>.ipa`。同时更新根目录的 `CHANGELOG.md`。
- 在仓库根目录运行 `swiftc ios/Klass/LessonFiles.swift ios/preview/LessonFilesCheck.swift -o /tmp/klass-lesson-check && /tmp/klass-lesson-check`，可核对文件匹配、字幕解析和长文件名。
- 正式工程最低系统为 27.3。若仅有 27.2 模拟器，可在 Debug 模拟器构建命令中临时指定 `IPHONEOS_DEPLOYMENT_TARGET=27.2`，不要修改发布设置。
- 本地回放测试使用 `python3 ios/scripts/fixture.py <测试视频.mp4>`。给 Debug 模拟器进程传入 `KLASS_PREVIEW_URL=http://127.0.0.1:18763/learn/videoreview/demo?id=1&realSection=3` 和 `KLASS_SMOKE=1`，结果存入 App 数据容器的 `Documents/smoke.json`。
- 真机请用两套尺寸分别检查登录跳转、参与课程列表、横竖屏无边框、左缘返回、下载源验证、锁屏传输、真实转录与课件、习题生成、录制声音以及 iPad 窄窗口布局。
