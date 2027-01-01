<div align="center">
  <img src="outputs/yunlecture/extension/icons/klass-128.png" width="80" alt="klass">
  <h1>klass</h1>
  <p>云南大学「云大学堂」第三方学习工具</p>
  <p><a href="#安装-chrome-扩展">安装扩展</a> · <a href="#批量保存录像和转录">批量下载</a> · <a href="outputs/yunlecture/使用说明.md">完整手册</a> · <a href="ios/README.md">iOS 构建</a> · <a href="CHANGELOG.md">更新记录</a></p>
</div>

klass 把找课、看回放和整理复习资料放在同一个课程页面。登录后，首页优先显示本学期「我参与的」课堂。打开回放，就能按课时保存不同机位的录像、导出带时间戳的转录、从屏幕录像提取课件，或用自己的模型服务生成讲义与习题。

**只想下载录像、课件或转录？安装 Chrome 扩展即可，无需 Python 或 AI 密钥。** 课程和资料是否可用取决于登录账号的权限及学校实际提供的内容。

| 使用场景 | 选择哪个版本 | 主要功能 |
| --- | --- | --- |
| 在电脑上看课、集中下载 | [Chrome 扩展 0.17.0（ZIP）](https://github.com/kinkuaien/klass/releases/download/v0.17.0/klass-0.17.0.zip) | 课程筛选、大封面列表、深浅主题、专注与宽屏播放、批量下载、暂停和继续保存 |
| 把已有录像整理成离线资料 | [桌面工具 0.35.0（ZIP）](https://github.com/kinkuaien/klass/releases/download/v0.35.0/klass-0.35.0.zip) | 转录校对、课件提取、文字识别、离线复习页、课时 ZIP 导入导出，内含 Chrome 扩展 |
| 在 iPhone 或 iPad 上学习 | [iOS 0.2.0 工程](ios) | 课程浏览、手势返回、下载管理、文件分享和离线回看。暂无可直接安装的签名包，需自行构建签名 |

各端改动见[更新日志](CHANGELOG.md)。

## 安装 Chrome 扩展

1. [下载 Chrome 扩展 0.17.0](https://github.com/kinkuaien/klass/releases/download/v0.17.0/klass-0.17.0.zip)，解压到准备长期保留的位置。
2. 在 Chrome 116 或更高版本的地址栏输入 `chrome://extensions/`，打开右上角「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择解压出的 **`klass 0.17.0`** 文件夹。使用桌面包时选包内的 `extension`，使用源码时选 `outputs/yunlecture/extension`。所选目录内应直接包含 `manifest.json`。
4. 登录[云大学堂](https://course.ynu.edu.cn/learn/)，打开一节已有回放的课。播放器下方出现「录像下载」「转录」「课件」「教辅」「批量下载」即表示工具栏已加载。

更新时将新版文件放回原目录，在扩展管理页点击 klass 的重新加载按钮，再刷新课程页。安装后请保留扩展目录。

## 批量保存录像和转录

例如，想保存第 13 周周五的屏幕录像和逐字稿，可以这样操作。

1. 点播放器下方的「批量下载」，筛选「第13周」，再搜索 `周五`，点「选择筛选结果」。想选整门课时用「全选课时」。核对已选数量，换筛选条件会保留先前的选择。
2. **只要文字**时，选择「转录 TXT」「字幕 SRT」或「TXT + SRT」，直接点批量下载。**录像和文字都需要**时，先点「读取所选课时」，等视频和转录一起读完。
3. 点「查看队列」核对文件名。默认只勾选屏幕画面，可按类型批选或逐节调整。点击下载，在保存页选择文件夹，等保存完成再关页面。
4. 回到原回放页，保持勾选，选好转录格式并批量下载。已读完整的课时会直接复用，只补读缺失或不完整的课时。刷新页面或切换课时会清除本页的转录缓存。
5. 需要暂时离开时，点「暂停保存」，回来后点「继续保存」。单节录像、批量录像和批量转录都适用。当前文件会保留进度，后面的文件会等待。暂停期间请保持保存页打开，不要刷新。
6. 停止、刷新或连接中断后，未写完的文件需要从头传输。在原保存页点「只看未完成」，再点「只重试此项」或「在原文件夹重试」。同名且内容相同的转录会跳过，内容不同的会另存，保留你的校对稿。

| 线路 | 画面 | 保存文件名示例 |
| --- | --- | --- |
| 1 | 教师 | `11 月 27 日 第 3 节 数据结构_教师画面.mp4` |
| 2 | 屏幕，适合提取课件 | `11 月 27 日 第 3 节 数据结构_屏幕画面.mp4` |
| 3 | 学生 | `11 月 27 日 第 3 节 数据结构_学生画面.mp4` |

实际可选画面以该课时提供的来源为准。读取过程中可以在当前课时结束后停止，失败的课时可单独重试。视频队列按课程隔离，「清空本课队列」不会删除已经保存到电脑的文件。

## 课件、转录与教辅

- **下载原课件**。在「课件」里查找老师上传的 PPT 或 PPTX 附件。有原文件时优先使用。
- **只有屏幕录像**。打开提取工具，读取屏幕录像或选择本机视频，填起止时间、预览并裁剪投影区域。识别途中能停止并继续，点缩略图可放大检查。勾选需要的页后导出 PPTX。每页是一张截图，原稿的可编辑文字和动画无法恢复。
- **查找老师讲过的内容**。打开「转录」，复制或导出带时间戳的 UTF-8 TXT，或保存可加载到播放器的 SRT。字幕结束时间由下段起点和录像时长估算。若原站没有语音文本，可在桌面端导入 SRT 或使用 Whisper 补做。
- **生成习题**。打开「教辅」，读取本节转录，按需粘贴课件文字。在「教辅服务设置」填写兼容 Chat Completions 的服务地址、模型 ID 和服务商要求的密钥。长课默认处理选中的一段。选择「整节」会分次调用模型，题数按每段计算。中断时可在同一面板继续未完成的段落。生成后能核对引用原文，分别下载无答案练习和含解析的讲义。

使用远程模型时，所选文字会发送给你配置的服务商，可能产生费用。请先确认允许发送这些内容，并对照原课核实生成结果。希望在本机处理，可参考[桌面手册](outputs/yunlecture/使用说明.md)中的 Ollama 配置。

## 桌面端与移动端

**桌面端**需要 Python 3.11 和 FFmpeg，图形窗口还需要 Tk。解压[桌面工具 0.35.0](https://github.com/kinkuaien/klass/releases/download/v0.35.0/klass-0.35.0.zip)，在 `klass 0.35.0` 文件夹中打开终端。使用源码时，在仓库的 `outputs/yunlecture` 目录执行相同命令。

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python desktop.py
```

macOS 也可以在完成依赖安装后双击「打开课时整理.command」。选择「从录像制作」生成离线复习页，或选「只提取课件」导出 PDF 和 PPTX。点「匹配同课转录」可在录像目录找同一课时的 TXT 或 SRT。兼容的 MP4 会优先保留原始音视频流。Whisper 和 OCR 按需配置。

**离线复习**可在浏览器中打开课时文件夹里的 `复习.html`。用空格分隔关键词搜索转录，点时间戳回听，点「标记重点」记录片段。再次打开可选择继续上次进度。换浏览器、移动文件、使用隐私窗口或清除本地数据都可能丢失进度，请及时导出重点 TXT。

**iPhone 和 iPad** 可在下载列表里搜索课名或筛选录像、转录、课件。离线复习支持自动匹配同课字幕、续播、标记和分享重点时间。工程的最低部署目标为 iOS / iPadOS 27.3。使用支持该目标的 Xcode 打开 `ios/Klass.xcodeproj`，在 Signing & Capabilities 中选择自己的开发团队。真机安装需要有效签名。详见 [iOS 构建与测试说明](ios/README.md)。

## 常见问题

| 遇到的情况 | 可以怎么做 |
| --- | --- |
| 首页找不到某门课 | 展开「筛选」，核对所属学期和「我参与的」，也可以切换到「全部」搜索。 |
| 扩展已开启，工具栏没出现 | 刷新已打开的回放页，检查扩展是否有权访问云大学堂，以及外观设置是否隐藏了工具栏。 |
| 有回放却没有 MP4 下载按钮 | 查看来源状态。分段流不一定有单个可下载文件。仅在课程允许录制时使用扩展录制功能。 |
| 转录不全 | 清除语音文本搜索条件，等待列表加载后再读取。保存部分转录时请留意文件名中的「部分转录」。 |

## 开发与反馈

测试会在临时目录生成一节 60 秒的无声课和配套资料，使用模拟站点和模型应答。无需提供个人账号、课堂文件或密钥。准备好 Python 3.11、FFmpeg（含 ffprobe 和 libx264）、Node.js 18+、npm 和 OpenSSL。在仓库根目录运行以下命令。

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r outputs/yunlecture/requirements.txt
python3 -I outputs/yunlecture/preview/check_desktop.py
npm --prefix outputs/yunlecture/preview ci
(cd outputs/yunlecture/preview && npx playwright install chromium)
npm --prefix outputs/yunlecture/preview test
npm --prefix ios/preview ci
npm --prefix ios/preview run check
```

也可以将 `KLASS_CHROME` 设为已安装的 Chrome 可执行文件路径，跳过下载 Chromium。要手动体验离线课时，可运行 `python3 -I outputs/yunlecture/preview/fixture.py ./演示课时`，目标目录需为空。构建独立扩展包和桌面包用 `python3 scripts/package_desktop.py`，只读取 Git 暂存区的发行文件。真实站点的账号权限、视频来源、文件夹授权和外部模型仍需在自己的环境验证。

[提交问题](https://github.com/kinkuaien/klass/issues)时请附平台、版本、操作步骤、预期与实际结果。截图请遮盖姓名、学号和课程链接中的参数。不要上传密钥、Cookie、课堂录像或转录原文。

klass 是独立开发的第三方项目，与云南大学及平台运营方无隶属关系。仅在授权范围内访问和保存课程资料，请尊重教师和同学的隐私及课件版权。

界面设计参考 [BewlyBewly](https://github.com/BewlyBewly/BewlyBewly)。相关[上游许可](outputs/yunlecture/extension/appearance/LICENSE-BewlyBewly.txt)、[壁纸来源](outputs/yunlecture/extension/appearance/assets/WALLPAPERS.md)、[字体说明](outputs/yunlecture/extension/appearance/assets/)和[第三方库许可](outputs/yunlecture/extension/vendor/)随源码保留。
