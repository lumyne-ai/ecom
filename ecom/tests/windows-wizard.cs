using System;
using System.IO;
using System.Windows.Forms;
using EcomSetup;

class WizardTest {
  [STAThread]
  static int Main() {
    int attempts = 0;
    try {
      Payload.CopyChecked(new MemoryStream(new byte[]{1}),Stream.Null,Release.Archive,delegate {});
      return 1;
    } catch (InvalidDataException) {}
    using (var cancel = new Wizard(delegate { attempts++; })) {
      cancel.Show();
      cancel.CancelButton.PerformClick();
      if (attempts != 0 || cancel.Visible) return 2;
    }
    using (var wizard = new Wizard(delegate(bool desktop,bool pin,Action<string,int> report) {
      if (!desktop || pin) throw new Exception("options");
      report("test",50);
      report("test",-1);
      if (++attempts == 1) throw new IOException("retry");
    })) {
      wizard.Show();
      var button = (Button)wizard.AcceptButton;
      foreach (string expected in new string[]{"重试","启动 Ecom"}) {
        button.PerformClick();
        wizard.Close();
        if (!wizard.Visible || button.Enabled) return 3;
        var until = DateTime.UtcNow.AddSeconds(5);
        while (!button.Enabled && DateTime.UtcNow < until) Application.DoEvents();
        if (button.Text != expected) return 4;
      }
      wizard.CancelButton.PerformClick();
      if (wizard.Visible || attempts != 2) return 5;
    }
    Console.WriteLine("PASS corruption cancel close-guard retry completion");
    return 0;
  }
}
