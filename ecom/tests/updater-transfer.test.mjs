import test from 'node:test';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const exec = promisify(execFile);
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'ecom-transfer-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

test('Mac package transfer handles resume, full fallback, bad ranges and short reads',
  { skip: process.platform !== 'darwin' }, async t => {
    const cwd = fixture(t);
    const source = readFileSync(new URL('../updater/EcomUpdater.swift', import.meta.url), 'utf8');
    writeFileSync(join(cwd, 'test.swift'), source.slice(0, source.indexOf('#if !ECOM_REPAIR')) + String.raw`
final class Mock: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        precondition(request.value(forHTTPHeaderField: "Range") == "bytes=3-")
        let url = request.url!, mode = url.lastPathComponent
        let full = mode == "full"
        let headers = full ? ["Content-Length":"6"] :
            ["Content-Length":"3", "Content-Range": mode == "bad" ? "bytes 2-4/6" : "bytes 3-5/6"]
        let response = HTTPURLResponse(url: url, statusCode: full ? 200 : 206,
                                       httpVersion: nil, headerFields: headers)!
        client!.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client!.urlProtocol(self, didLoad: Data((full ? "abcdef" : mode == "short" ? "d" : "def").utf8))
        client!.urlProtocolDidFinishLoading(self)
    }
}
@main struct Test {
    static func main() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [Mock.self]
        for mode in ["resume", "full", "bad", "short"] {
            let file = URL(fileURLWithPath: mode)
            try Data("abc".utf8).write(to: file)
            let output = try FileHandle(forWritingTo: file)
            try output.seekToEnd()
            let transfer = PackageTransfer(output, offset: 3) { _,_,_ in }
            do {
                try await transfer.run(URL(string:"https://registry.npmjs.org/" + mode)!, configuration: config)
                precondition(mode == "resume" || mode == "full")
            } catch {
                guard mode == "bad" || mode == "short" else { throw error }
            }
            try output.close()
            let result = try String(contentsOf: file, encoding: .utf8)
            precondition(result == (mode == "bad" ? "abc" : mode == "short" ? "abcd" : "abcdef"))
        }
        precondition(transferDetail(1000, 31000, 1000).contains("30 秒"))
        precondition(!transferDetail(1000, -1, 1000).contains("约剩"))
    }
}
`, { flag: 'wx' });
    await exec('xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', 'test.swift', '-o', 'test'], { cwd });
    await exec(join(cwd, 'test'), [], { cwd });
  });

// Exercise the actual Framework transfer methods on .NET without WinForms.
// Only the test assembly accepts the local HTTP fixture.
test('Windows parts resume, reuse verified bytes and reject bad responses', async t => {
  const cwd = fixture(t);
  const server = createServer((req, res) => {
    if (req.url === '/retry' && req.headers.range === 'bytes=4-') {
      return res.writeHead(206, { 'Content-Range': 'bytes 4-5/6', 'Content-Length': 2 }).end('ef');
    }
    if (req.headers.range !== 'bytes=3-') return res.writeHead(400).end();
    if (req.url === '/retry') return res.writeHead(206, { 'Content-Range': 'bytes 3-5/6' }).end('d');
    if (req.url === '/full') return res.writeHead(200, { 'Content-Length': 6 }).end('abcdef');
    res.writeHead(206, { 'Content-Range': req.url === '/bad' ? 'bytes 2-4/6' : 'bytes 3-5/6', 'Content-Length': 3 });
    res.end(req.url === '/corrupt' ? 'xyz' : 'def');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const cs = readFileSync(new URL('../updater/windows/EcomUpdater.cs', import.meta.url), 'utf8');
  function block(first, last) {
    const start = cs.indexOf(first), end = cs.indexOf(last, start);
    if (start < 0 || end <= start) throw new Error('Missing transfer source');
    return cs.slice(start, end);
  }
  const sdk = (await exec('dotnet', ['--version'])).stdout.split('.')[0];
  writeFileSync(join(cwd, 'test.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net'+sdk+'.0</TargetFramework><OutputType>Exe</OutputType></PropertyGroup></Project>', { flag: 'wx' });
  writeFileSync(join(cwd, 'Program.cs'), [
    'using System; using System.IO; using System.Net; using System.Text; using System.Threading;',
    'using System.Collections.Generic; using System.Security.Cryptography; using System.Diagnostics; using System.Text.RegularExpressions;',
    'class Program { static bool Allowed(Uri u) {return u.IsLoopback;}',
    block('internal static void Require(', 'static string Get('),
    block('internal static string S(', 'internal static Dictionary<string,object> ReadObject'),
    block('static string Hex(', 'static void PrivateDirectory'),
    block('static HttpWebResponse Open(', 'static Dictionary<string,object> Metadata'),
    block('static void CopyBounded(', 'static void ReadExactly'),
    block('internal static string TransferDetail(', 'static void FetchParts('),
    `static void Main(string[] args) {
      byte[] data=Encoding.ASCII.GetBytes("abcdef");
      string integrity="sha512-"+Convert.ToBase64String(SHA512.HashData(data));
      var part=new Dictionary<string,object>{{"integrity",integrity},{"tarballBytes",6},{"tarballSha256",Hex(SHA256.HashData(data))}};
      foreach(string mode in new[]{"resume","full","retry","bad","corrupt"}) {
        Directory.CreateDirectory(mode);
        string file=Path.Combine(mode,HashText(integrity)+".partial");
        File.WriteAllText(file,"abc");
        try {
          DownloadPart(new Uri(args[0]+mode),mode,mode+".tgz",part,(n,r,m)=>{});
          Require(File.ReadAllText(mode+".tgz")=="abcdef","Wrong bytes");
          DownloadPart(new Uri(args[0]+"unused"),mode,mode+".copy",part,(n,r,m)=>{});
        } catch(InvalidDataException) { if(mode!="bad"&&mode!="corrupt")throw; }
        Require(File.Exists(mode+".tgz")==(mode=="resume"||mode=="full"||mode=="retry"),"Unexpected output");
      }
      Require(TransferDetail(1000,31000,1000).Contains("30 秒"),"ETA");
    }}`
  ].join('\n'), { flag: 'wx' });
  await exec('dotnet', ['run', '--project', 'test.csproj', '--', 'http://127.0.0.1:'+server.address().port+'/'],
    { cwd, env: { ...process.env, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' } });
});
