# klass 回放页适配案例

## 上游参考

[BewlyBewly](https://github.com/BewlyBewly/BewlyBewly) 可对照外观设置、桌面与工具栏设置以及 Dock 的交互。已核对的源码归档含 `src/components/Settings/Appearance/Appearance.vue`、`src/components/Settings/DesktopAndDock/DesktopAndDock.vue`、`src/components/Dock/Dock.vue` 和 `src/stores/settingsStore.ts`。该归档根许可证为 MIT。klass 在 `extension/appearance/LICENSE-BewlyBewly.txt` 保存上游许可，字体与壁纸的出处和许可在 `extension/appearance/assets/`。对照不同版本时查实际文件树。

## 在代码里找哪一层

| 路径（相对项目根目录） | 用途 |
| --- | --- |
| `extension/appearance/preferences.js` | 默认值、校验、Chrome 存储。新增选项先确认旧设置缺少该键时的行为。 |
| `extension/appearance/start.js` | 路由、系统主题变化、界面挂载、异步重扫、存储和录制状态同步。 |
| `extension/appearance/player.js` | `adaptReplay` 检测学校回放布局，用 `data-ynlv-*` 标记原站节点。页面替换后清理旧标记。 |
| `extension/appearance/page.css`、`extension/appearance/ynu.css` | 通用主题和云大学堂细部样式。改左目录、右侧概要卡片、语音文本、时间戳优先看后者。 |
| `extension/appearance/interface.js`、`extension/appearance/interface.css` | 扩展面板使用 Shadow DOM，管理主题控件、Dock、更多菜单、键盘焦点和定位。 |

## 容易漏掉的真实页面状态

- 云大学堂回放根为 `#main > .review_student`。左课时目录为 `.menu_drawer`，右资料栏为 `.right_panel_container`，播放区在 `.left_content > .player_box_container`。目录和资料栏是独立节点，分开适配。出现背景已变暗而右栏仍白底、时间戳变浅的问题时，查原站组件的背景和前景层叠。
- 右资料栏验收本节概要、笔记、智能问答、语音文本，以及内部滚动、标签激活、时间戳和搜索框。目录验收展开、当前节次、高亮和未开放项。视频有教师与投影同屏或多元素时保留原站控件与纵横比。
- 播放器下方的 Dock 会随播放器尺寸和目录抽屉状态调整；窗口缩窄、目录打开或滚动后都应检查。界面需要在 Dock 被隐藏时保留设置入口。klass 使用扩展图标的右键菜单进入外观设置，左键已有录制用途。
- 关闭外观时确认恢复站点原始布局；切课时确认旧节点标记已清。验证前台网站实际回放、录制时隐藏 Dock、刷新设置仍生效。有账号依赖时，可用精简样页验证结构与回归，再明确记录真实站点核对到了哪些状态。
