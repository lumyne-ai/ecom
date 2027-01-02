import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { taskCommand } from '../lib/browser/task.mjs'
import { cdpCommand, withCdpTarget } from '../lib/browser/cdp.mjs'
import { fill, review, attempt } from '../lib/actions/douyin/video.mjs'
import { hash, preflight } from '../lib/actions/douyin/plan.mjs'
import { waitFor } from '../lib/actions/douyin/session.mjs'
const page = `<!doctype html><meta charset=utf-8>
<button class="account-trigger-demo">Demo</button><div>AI工坊</div>
<button onclick="history.pushState({},'', '/creator-micro/content/upload')">发布视频</button>
<input type=file accept="video/mp4"><div>@Demo</div>
<input placeholder="填写作品标题"><div class="editor-kit-container" contenteditable=true></div>
<div>自主声明</div><button id="dec" onclick="dialogBox.hidden=false">请选择自主声明</button><div>扩展信息</div>
<div id="dialogBox" hidden>请选择声明类型<button>内容由AI生成</button>
<button onclick="dialogBox.hidden=true;dec.textContent='内容由AI生成'">确定</button></div>
<div><div class="cover-example" onclick="covers.hidden=false">选择封面<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAUEBA=="></div>竖封面</div>
<div id="covers" hidden><div id="ratio">竖封面预览</div>
<div>点击上传文件<input class="semi-upload-hidden-input" type=file accept="image/png" onchange="log.push(this.files[0].name)"></div>
<button onclick="ratio.textContent='横封面预览'">设置横封面</button><button onclick="covers.hidden=true">完成</button></div>
<div>重新上传</div><div>封面检测通过</div><div>作品未见异常</div>
<label><input type=checkbox checked>公开</label><label><input type=checkbox checked>允许</label><label><input type=checkbox checked>立即发布</label>
<button>预览视频</button><button onclick="log.push('submit');this.textContent='发布成功'">发布</button>
<script>window.log=[]</script>`
const { ECOM_TEST_INSTANCE: instance, ECOM_TEST_CONTAINER: container } = process.env
test(
  'opt-in Ecom loopback editor exercises a single cover and a simulated submit',
  { skip: !(instance && container), timeout: 60000 },
  async (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ecom-video-'))
    const old = process.env.HOME
    const video = path.join(tmp, 'fixture.mp4'),
      cover = path.join(tmp, 'cover.png'),
      file = path.join(tmp, 'body.txt')
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
    for (const dest of [video, cover]) {
      assert(!fs.existsSync(dest))
      execFileSync('ffmpeg', [
        '-n',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=blue:s=600x800',
        '-frames:v',
        '1',
        dest,
      ])
    }
    assert(!fs.existsSync(file))
    fs.writeFileSync(file, 'Sample text', { flag: 'wx' })
    let plan
    try {
      process.env.HOME = tmp
      plan = await preflight({
        title: 'Demo title',
        video,
        cover,
        'description-file': file,
        visibility: 'public',
        declaration: 'ai-generated',
      })
    } finally {
      process.env.HOME = old
    }
    const server = createServer((q, r) => {
      r.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; img-src data:; script-src 'unsafe-inline'",
      })
      r.end(page)
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    t.after(() => server.close())
    const origin = 'http://127.0.0.1:' + server.address().port
    const start = await taskCommand('task open', { instance, container, url: origin + '/' })
    const task = { instance, 'task-id': start.taskId }
    t.after(() => taskCommand('task finish', task))
    const ep = await cdpCommand('endpoint', { instance })
    const guard = async () => {
      const s = await taskCommand('task status', task)
      assert.equal(s.state, 'agent')
      assert.equal(s.containerId, container)
      assert.equal(s.targetId, start.targetId)
      return !s.busy
    }
    await waitFor(guard)
    const { targets } = await cdpCommand('tabs', { instance })
    assert.equal(targets.find((x) => x.id === start.targetId).url, origin + '/')
    await withCdpTarget(
      ep.httpUrl.replace('http:', 'ws:') + '/devtools/page/' + start.targetId,
      () => {},
      async (call) => {
        const evaluate = async (fn, arg, obj = false) => {
          assert(await guard())
          const r = await call('Runtime.evaluate', {
            expression:
              'location.origin==='
              + JSON.stringify(origin)
              + '?('
              + fn.toString()
              + ')('
              + JSON.stringify(arg)
              + '):null',
            returnByValue: !obj,
          })
          assert(!r.exceptionDetails)
          return obj ? r.result.objectId : r.result.value
        }
        const ctx = { evaluate, call, guard },
          data = {
            key: randomUUID(),
            binding: { taskId: start.taskId },
            fields: plan.fields,
            digest: plan.digest,
          }
        const state = await fill(ctx, data, { ...plan, video, cover })
        data.appearance = hash(state.evidence)
        const result = review(data, state)
        assert(result.ready, JSON.stringify(state.checks))
        assert.deepEqual(await evaluate(() => window.log), ['cover.png', 'landscape.png'])
        await attempt(tmp, data, ctx, result.confirm)
        assert.deepEqual(await evaluate(() => window.log), ['cover.png', 'landscape.png', 'submit'])
      },
    )
  },
)
