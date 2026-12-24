# 守岸人模板字体

当前保留原版字体效果。以下文件仅在本机及用户服务器私有使用，不包含在 GitHub 仓库中，也不内嵌到公开的 HTML 构建产物中。

| 文件 | Family | 用途 |
| --- | --- | --- |
| `private/msyh.ttf` | Microsoft YaHei | 正文、开场、收尾小字 |
| `private/msyhbd.ttf` | Microsoft YaHei | 主标题、事项标题及其他粗体 |
| `private/STKAITI.TTF` | STKaiti | 收尾大字、署名 |
| `private/georgia.ttf` | Georgia | 日期 |
| `private/georgiab.ttf` | Georgia | 英文背景装饰 |

渲染器优先通过 `template.json` 的 `fonts` 配置加载本模板 `private/` 中的字体文件。微软雅黑 TTF 从系统 TTC 中提取并核对了字体名称，保留原字形；其他三份文件直接复制。缺少文件时警告并回退。仅在明确部署服务器时，将字体单独复制到服务器对应模板的 `assets/fonts/private/`。不提前上传、不注册到服务器系统字体目录；GitHub 更新不带这些文件。缺失字体时的回退见 [模板规范](../../../../docs/template-spec.md)。

若本地需要另存副本，使用本目录下的 `private/`，它已被 Git 忽略。不要强制添加到 Git，也不要提交含这些字体的 HTML、压缩包或字体子集。后续新增可公开分发的字体应放在模板自己的字体目录，并附授权说明。

## 云端开源备用字体

在仓库根目录执行 `bash tools/install_open_fonts.sh`。脚本从 [Noto CJK](https://github.com/notofonts/noto-cjk) 的固定提交下载简体中文黑体常规与粗体、宋体常规，验证 SHA-256，并从本机 fonts-liberation 包复制 [Liberation Serif](https://github.com/liberationfonts/liberation-fonts) 常规与粗体。两套字体均采用 SIL OFL 1.1，授权文件随字体保存在本地的 `open/`。脚本保留已有不同文件并报错，不写入 `private/`。部署到新环境需重新安装，字体文件不随 Git 分发。

模板目录内优先使用原版字体，缺少时按角色选用备用字体。若本地仍有角色缺少可用字体，渲染器再扫描系统字体。使用备用字体时收尾为宋体，日期为 Liberation Serif，换行和高度可能变化。原版文件缺失提示与成功出图可以同时出现。
