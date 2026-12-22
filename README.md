# klass

云南大学云大学堂学习工具，支持按课时整理课堂回放、课件和带时间戳的转录，并根据学习资料生成教辅与练习。

## Chrome 扩展

1. 下载并解压仓库，或使用 Git 克隆到固定目录。
2. 在 Chrome 打开 `chrome://extensions/`，开启开发者模式，点击「加载已解压的扩展程序」，选择 [extension](outputs/yunlecture/extension) 文件夹。
3. 登录[云大学堂](https://course.ynu.edu.cn/learn/)，打开课程回放。在播放器下方选择「录像下载」「批量下载」「转录」「课件」或「教辅」。

批量下载默认选中屏幕画面。读取课时时会同时获取转录，同一页面再次导出 TXT 时只补读缺失或不完整的课时。

## 桌面工具

安装与使用方法见[使用说明](outputs/yunlecture/使用说明.md)。在 [preview](outputs/yunlecture/preview) 目录运行 `npm ci`、`npx playwright install chromium` 和 `npm test` 可执行模拟回放及首页检查。

## iPhone 和 iPad

使用 Xcode 打开 `ios/Klass.xcodeproj`，构建和签名步骤见 [iOS 使用说明](ios/README.md)。

## 使用范围

仅处理本人有权访问和保存的课程资料。使用自选 API 生成教辅前，请确认允许将所选内容发送给服务提供方。请勿提交密钥、登录凭据或课堂录像。

[版本记录](CHANGELOG.md) · [BewlyBewly 许可](outputs/yunlecture/extension/appearance/LICENSE-BewlyBewly.txt)
