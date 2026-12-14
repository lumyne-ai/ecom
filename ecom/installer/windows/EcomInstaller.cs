using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace EcomSetup {
  // The web package wraps the complete signed offline installer. No download,
  // command-line forwarding, or modification of the update protocol.
  internal static class Payload {
    internal static readonly string Folder = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Ecom", "Application");
    internal static readonly string Browser = Path.Combine(Folder, "Ecom.exe");

    internal static string Preferences(bool desktop, bool taskbar) {
      return "{\"distribution\":{\"do_not_create_desktop_shortcut\":" +
          (desktop ? "false" : "true") + ",\"do_not_create_taskbar_shortcut\":" +
          (taskbar ? "false" : "true") + "}}";
    }

    internal static void CopyChecked(Stream source, Stream target, string expected, Action<int> progress) {
      using (var sha = SHA256.Create()) {
        byte[] block = new byte[1024 * 1024];
        int count, previous = -1;
        while ((count = source.Read(block, 0, block.Length)) > 0) {
          sha.TransformBlock(block, 0, count, null, 0);
          target.Write(block, 0, count);
          int percent = (int)(100L * source.Position / source.Length);
          if (percent != previous) progress(percent);
          previous = percent;
        }
        sha.TransformFinalBlock(block, 0, 0);
        if (BitConverter.ToString(sha.Hash).Replace("-", "").ToLowerInvariant() != expected)
          throw new InvalidDataException("文件校验失败，请从官网下载完整的安装包。");
      }
    }

    internal static void Extract(Stream output, Action<int> progress) {
      using (var input = typeof(Payload).Assembly.GetManifestResourceStream("EcomSetup.exe")) {
        if (input == null) throw new InvalidDataException("安装包缺少程序文件，请重新下载。");
        CopyChecked(input, output, Release.Archive, progress);
      }
    }

    internal static void VerifyInstalled(string folder, Action<int> progress) {
      string exe = Path.Combine(folder, "Ecom.exe");
      using (var stream = File.OpenRead(exe))
        CopyChecked(stream, Stream.Null, Release.Exe, delegate(int n) { progress(n / 10); });
      foreach (string dir in Directory.GetDirectories(folder)) {
        Version version;
        if (!Version.TryParse(Path.GetFileName(dir), out version)) continue;
        string metadata = Path.Combine(dir, "ecom-update.json");
        if (!File.Exists(metadata) || !File.ReadAllText(metadata).Contains(Release.Revision)) continue;
        using (var updater = File.OpenRead(Path.Combine(dir, "EcomUpdater.exe")))
          CopyChecked(updater, Stream.Null, Release.Updater, delegate {});
        using (var dll = File.OpenRead(Path.Combine(dir, "chrome.dll")))
          CopyChecked(dll, Stream.Null, Release.Framework, delegate(int n) { progress(10 + n * 90 / 100); });
        return;
      }
      throw new IOException("未找到对应版本的组件，请确认已关闭 Ecom 后重试。");
    }

    internal static void Install(bool desktop, bool taskbar, Action<string,int> report) {
      foreach (var process in Process.GetProcessesByName("Ecom")) {
        using (process) {
          try {
            if (String.Equals(process.MainModule.FileName, Browser, StringComparison.OrdinalIgnoreCase))
              throw new IOException("请先关闭正在运行的 Ecom，再重试。");
          } catch (InvalidOperationException) {} catch (System.ComponentModel.Win32Exception) {}
        }
      }
      string work = Path.Combine(Path.GetTempPath(), "EcomSetup-" + Guid.NewGuid().ToString("N"));
      Directory.CreateDirectory(work);
      string setup = Path.Combine(work, "mini_installer.exe");
      string prefs = Path.Combine(work, "preferences.json");
      try {
        using (var file = new FileStream(setup, FileMode.CreateNew, FileAccess.Write, FileShare.None))
          Extract(file, delegate(int n) { report("正在解包并校验安装文件", n); });
        File.WriteAllText(prefs, Preferences(desktop, taskbar), new UTF8Encoding(false));
        report("正在安装 Ecom", -1);
        var start = new ProcessStartInfo(setup, "--do-not-launch-chrome --installerdata=\"" + prefs + "\"") {
          UseShellExecute = false, WorkingDirectory = work
        };
        using (var child = Process.Start(start)) {
          child.WaitForExit();
          if (child.ExitCode != 0)
            throw new IOException("安装程序返回错误 " + child.ExitCode + "。请检查磁盘空间和安装目录权限后重试。");
        }
        VerifyInstalled(Folder, delegate(int n) { report("正在验证已安装的程序", n); });
      } finally {
        try {
          File.Delete(prefs);
          File.Delete(setup);
          Directory.Delete(work);
        } catch (IOException) {} catch (UnauthorizedAccessException) {}
      }
    }
  }

  internal sealed class Wizard : Form {
    static readonly Color Ink = Color.FromArgb(19, 42, 62);
    static readonly Color Muted = Color.FromArgb(77, 101, 119);
    static readonly Color Teal = Color.FromArgb(0, 119, 120);
    readonly Label title, detail, stage;
    readonly Panel options;
    readonly CheckBox desktop, taskbar;
    readonly Button primary, secondary;
    readonly ProgressBar bar;
    readonly Action<bool,bool,Action<string,int>> install;
    bool busy, complete;

    T Place<T>(Control parent, T control, int x, int y, int width, int height) where T : Control {
      control.SetBounds(x, y, width, height);
      parent.Controls.Add(control);
      return control;
    }

    Label TextAt(Control parent, string value, int x, int y, int w, int h, float size, Color color, bool bold) {
      return Place(parent, new Label {
        Text = value, ForeColor = color, BackColor = Color.Transparent, UseMnemonic = false,
        Font = new Font("Microsoft YaHei UI", size, bold ? FontStyle.Bold : FontStyle.Regular),
        TextAlign = ContentAlignment.MiddleLeft
      }, x, y, w, h);
    }

    internal Wizard(Action<bool,bool,Action<string,int>> installer) {
      install = installer;
      SuspendLayout();
      AutoScaleDimensions = new SizeF(96, 96);
      AutoScaleMode = AutoScaleMode.Dpi;
      Font = new Font("Microsoft YaHei UI", 10);
      ForeColor = Ink;
      Text = "云舒 · Ecom 安装向导";
      Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
      ClientSize = new Size(580, 432);
      FormBorderStyle = FormBorderStyle.FixedSingle;
      MaximizeBox = false;
      StartPosition = FormStartPosition.CenterScreen;
      BackColor = Color.White;
      var header = Place(this, new Panel { BackColor = Color.FromArgb(238,248,248) }, 0,0,580,94);
      using (var stream = typeof(Wizard).Assembly.GetManifestResourceStream("Brand.png"))
      using (var logo = Image.FromStream(stream))
        Place(header, new PictureBox { Image = new Bitmap(logo,112,112), SizeMode = PictureBoxSizeMode.Zoom }, 30,19,56,56);
      TextAt(header, "云舒 · Ecom", 98,13,270,40,16,Ink,true);
      TextAt(header, "多店铺运营浏览器", 99,51,270,26,10,Muted,false);
      TextAt(header, "Windows x64   /   " + Release.Version, 384,30,194,34,9,Muted,false);
      title = TextAt(this, "欢迎安装 Ecom", 30,112,520,42,17,Ink,true);
      detail = TextAt(this, "将为当前 Windows 用户安装，已有账号和配置会保留。", 31,156,520,32,10,Muted,false);
      options = Place(this, new Panel(), 30,198,520,146);
      TextAt(options, "安装位置", 1,0,515,25,9,Muted,false);
      Place(options, new TextBox { Text = Payload.Folder, ReadOnly = true, TabStop = false, BorderStyle = BorderStyle.FixedSingle,
        BackColor = Color.WhiteSmoke, AccessibleName = "安装位置" }, 3,28,512,28);
      desktop = Place(options, new CheckBox { Text = "创建桌面快捷方式", Checked = true }, 3,69,236,31);
      taskbar = Place(options, new CheckBox { Text = "固定到任务栏" }, 258,69,240,31);
      TextAt(options, "如果 Windows 要求确认，请在系统提示中允许固定。", 1,103,515,28,9,Muted,false);
      stage = TextAt(this, "", 32,208,515,68,10,Muted,false);
      stage.Visible = false;
      bar = Place(this, new ProgressBar { Visible = false, AccessibleName = "当前步骤进度" }, 34,285,510,12);
      Place(this, new Panel { BackColor = Color.FromArgb(225,232,236) }, 0,351,580,1);
      secondary = Place(this, new Button { Text = "取消", FlatStyle = FlatStyle.Flat }, 304,370,100,42);
      secondary.FlatAppearance.BorderColor = Color.FromArgb(199,212,217);
      primary = Place(this, new Button { Text = "开始安装", FlatStyle = FlatStyle.Flat,
        BackColor = Teal, ForeColor = Color.White }, 418,370,130,42);
      primary.FlatAppearance.BorderSize = 0;
      primary.Click += OnPrimary;
      secondary.Click += delegate { Close(); };
      CancelButton = secondary;
      AcceptButton = primary;
      ActiveControl = primary;
      FormClosing += delegate(object sender, FormClosingEventArgs e) {
        if (busy && e.CloseReason == CloseReason.UserClosing) e.Cancel = true;
      };
      ResumeLayout(true);
    }

    async void OnPrimary(object sender, EventArgs args) {
      if (busy) return;
      if (complete) {
        try {
          using (var exe = File.OpenRead(Payload.Browser))
            Payload.CopyChecked(exe, Stream.Null, Release.Exe, delegate {});
          Process.Start(new ProcessStartInfo(Payload.Browser) { UseShellExecute = false, WorkingDirectory = Payload.Folder });
          Close();
        } catch (Exception e) { MessageBox.Show(this, e.Message, "无法启动 Ecom"); }
        return;
      }
      busy = true;
      bool makeDesktop = desktop.Checked, pin = taskbar.Checked;
      primary.Enabled = secondary.Enabled = options.Visible = false;
      primary.Text = "安装中…";
      title.Text = "正在安装 Ecom";
      detail.Text = "请保持此窗口打开，安装完成后可以启动浏览器。";
      stage.Text = "正在准备安装文件";
      stage.Visible = true;
      bar.Value = 0;
      bar.Visible = true;
      try {
        await Task.Run(delegate {
          install(makeDesktop, pin, delegate(string text, int percent) {
            BeginInvoke((Action)delegate {
              stage.Text = text + (percent < 0 ? "…" : "   " + percent + "%");
              bar.Style = percent < 0 ? ProgressBarStyle.Marquee : ProgressBarStyle.Continuous;
              if (percent >= 0) bar.Value = percent;
            });
          });
        });
        complete = true;
        title.Text = "安装完成";
        detail.Text = "Ecom " + Release.Version + " 已安装并通过文件校验。";
        stage.Text = "现在可以打开浏览器，添加或管理店铺账号。";
        primary.Text = "启动 Ecom";
        secondary.Text = "关闭";
      } catch (Exception error) {
        title.Text = "安装未完成";
        detail.Text = "处理以下问题后，可以重新尝试安装。";
        stage.Text = error.Message;
        primary.Text = "重试";
      } finally {
        bar.Visible = busy = false;
        primary.Enabled = secondary.Enabled = true;
        primary.Focus();
      }
    }

    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();

    [STAThread]
    static int Main(string[] args) {
      if (args.Length != 0) {
        if (args.Length != 1 || args[0] != "--verify-payload") return 2;
        try { Payload.Extract(Stream.Null, delegate {}); return 0; }
        catch { return 1; }
      }
      using (var mutex = new Mutex(false, @"Local\EcomWebsiteInstaller")) {
        try { if (!mutex.WaitOne(0)) return 3; } catch (AbandonedMutexException) {}
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Wizard(Payload.Install));
        return 0;
      }
    }
  }
}
