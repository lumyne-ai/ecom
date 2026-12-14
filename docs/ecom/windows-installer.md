# Windows 官网安装向导

官网首装包使用标准文件名 `Ecom-<版本>-windows-x64.exe`。指定 `--with-installer` 时构建流程自动封装并签署向导。默认构建只生成应用更新载荷。

在 peter-new 的已同步 main 上执行 `node ecom/build-windows.mjs --with-installer`。官网使用回执中的 `installer`、`installerBytes` 和 `installerSha256`。npm 分片与更新器使用内层 EcomSetup.exe 和 `archiveSha256`。两个 EXE 分别签名、加时间戳和验签。

为当前已发布版本单独制作向导时执行 `node ecom/build-windows.mjs --with-installer --installer-from <原始签名安装器路径>`。构建会比对已发布记录、长度、散列及证书，输出 website-receipt.json。向导在签名前后通过 `--verify-payload` 读取内嵌文件并验证 SHA-256。

向导使用当前用户的固定安装目录，安装前可取消。桌面快捷方式默认开启，任务栏固定默认关闭，最终固定结果由 Windows 决定。用户确认后解包并校验，运行原生安装程序，核验浏览器、更新器及 chrome.dll，完成页提供启动按钮。

验收时运行 `node --test ecom/tests/windows-*.test.mjs`。Windows 交互会话中使用 Framework64 的 csc.exe 加 `/main:WizardTest /target:exe /platform:x64 /codepage:65001 /resource:assets\ecom-icon.png,Brand.png` 编译 EcomInstaller.cs、构建生成的 Release.cs 和 ecom/tests/windows-wizard.cs，在独立输出目录运行。发布前还需验证正式向导取消、无程序时安装、启动、配置保留和安装后签名，回读官网文件比对散列。
