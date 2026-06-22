# Shader 通用測試程式 — 設計文件

- **日期**: 2026-06-15
- **狀態**: 已核准,待實作計畫
- **目標**: 建立一個瀏覽器端、泛用且可擴充的 shader 測試程式,同時支援 WebGL2(GLSL ES 3.0)與 WebGPU(WGSL,含 compute),並附帶四個不同面向的範例。

## 1. 目標與非目標

### 目標
- 零安裝、跨裝置(瀏覽器即可開)的 shader 測試環境。
- 抽象出 renderer 層,讓同一個範例可在 WebGL2 與 WebGPU 上執行。
- 擴充新範例的成本極低:新增一個資料夾 + 一個 `ShaderExample` 物件即可自動出現在 UI。
- 涵蓋四個面向的內建範例:程序化動畫、Raymarching/SDF、紋理後處理、Compute 粒子模擬。

### 非目標
- 不做完整的 3D 場景編輯器或材質系統(避免被 three.js 之類重框架綁住)。
- 不做雲端儲存 / 帳號 / 分享後端(YAGNI;初期純前端)。
- 不追求覆蓋所有 WebGPU 進階特性,只覆蓋範例所需。

## 2. 技術選型

| 項目 | 選擇 | 理由 |
|------|------|------|
| 語言 | TypeScript | 型別安全是「可擴充」的基礎;範例 schema、uniform 定義靠型別約束 |
| 建置/開發 | Vite | HMR 讓 shader 存檔即時重載;快速冷啟動 |
| Renderer | 自訂薄抽象層 | 保持對 WebGL2/WebGPU 的完整控制,不被重框架限制 |
| UI 控制 | lil-gui | 輕量;從 uniform schema 自動生成控制項 |
| 測試 | Vitest + Playwright | 單元測試純邏輯;Playwright headless 做 smoke 與視覺回歸 |

被否決的方案:three.js/regl(框架綁手綁腳、regl 不含 WebGPU);純 vanilla 單檔(無型別、無模組化註冊機制,擴充性差)。

## 3. 架構

### 目錄結構
```
src/
├── core/
│   ├── Renderer.ts          # 抽象介面
│   ├── WebGL2Renderer.ts    # GLSL ES 3.0 實作
│   ├── WebGPURenderer.ts    # WGSL 實作 (含 compute pipeline)
│   ├── ShaderExample.ts     # 範例定義型別
│   └── registry.ts          # 範例自動註冊
├── inputs/
│   └── builtins.ts          # iResolution/iTime/iTimeDelta/iFrame/iMouse/iChannel
├── ui/
│   ├── App.ts               # canvas + 範例選單 + 錯誤主控台 + FPS
│   └── controls.ts          # 從 uniform schema 生成 lil-gui 控制項
├── lib/
│   ├── color.ts             # 色彩工具 (hex<->vec, hsv 等)
│   └── math.ts              # 數學工具
├── examples/
│   ├── 01-procedural-plasma/    # 程序化動畫 (WebGL2 + WebGPU 雙寫)
│   ├── 02-raymarch-sdf/         # Raymarching/SDF (WebGL2 + WebGPU 雙寫)
│   ├── 03-post-edge-detect/     # 多 pass 紋理後處理 (載入貼圖)
│   └── 04-compute-particles/    # Compute 粒子模擬 (WebGPU only)
└── main.ts
```

### 核心抽象:`Renderer` 介面
範例只描述「要畫什麼」,不關心底層 API。介面方法:

- `init(canvas: HTMLCanvasElement): Promise<void>`
- `compile(example: CompiledForApi): void` — 編譯該 API 對應的 pass;失敗時拋出帶行號的結構化錯誤
- `setUniform(name: string, value: UniformValue): void`
- `setTexture(channel: number, source: TexImageSource): void`
- `render(state: FrameState): void` — `FrameState` 含 time/frame/mouse/resolution
- `readback(passId: string): Promise<ArrayBuffer>` — compute readback(WebGL2 可不支援,回傳 reject)
- `dispose(): void`

兩個實作:`WebGL2Renderer`、`WebGPURenderer`。App 依瀏覽器能力與使用者選擇挑 renderer。

### `ShaderExample` 定義(擴充核心)
純資料 + shader 字串。一個範例 export 一個物件:

```ts
interface ShaderExample {
  id: string;
  title: string;
  description: string;
  supports: Array<'webgl2' | 'webgpu'>;   // 至少一個
  passes: PassDef[];                        // 單 pass 或多 pass (ping-pong)
  uniforms: UniformSchema[];                // 自動生成 UI 控制項
  textures?: TextureInput[];                // 需載入的貼圖
  sources: {                                // 雙寫:依 API 提供原始碼
    webgl2?: ShaderSources;
    webgpu?: ShaderSources;
  };
}
```

新增範例 = 在 `examples/` 放一個資料夾並 export 此物件;`registry.ts` 透過 Vite 的 `import.meta.glob` 自動收集,無需手動註冊。

### 內建輸入(Shadertoy 風格)
`builtins.ts` 提供 `iResolution`、`iTime`、`iTimeDelta`、`iFrame`、`iMouse`、`iChannel0..3`,降低撰寫範例的摩擦並讓既有 Shadertoy 知識可遷移。

### 關鍵能力
- **多 pass / ping-pong framebuffer**:支援後處理與 feedback 迴圈。
- **自動 UI**:uniform schema(float/int/bool/color/vec2/vec3/vec4 + min/max/step)自動生成滑桿與調色盤。
- **錯誤主控台**:shader 編譯錯誤顯示行號與訊息,絕不靜默吞掉。
- **能力偵測與降級**:WebGPU 不可用時,compute 範例顯示明確提示而非崩潰;範例選單標示其支援的 API。

## 4. 範例規格

| # | 名稱 | 面向 | API | 重點測試 |
|---|------|------|-----|----------|
| 01 | Procedural Plasma | 程序化圖案/動畫 | WebGL2 + WebGPU | UV 座標、iTime 動畫、noise、uniform 傳遞 |
| 02 | Raymarch SDF | Raymarching/SDF | WebGL2 + WebGPU | 距離場、迴圈、光照、較重片段計算 |
| 03 | Edge Detect | 紋理後處理 | WebGL2 (+WebGPU 若時間允許) | texture 輸入、多 pass、kernel 卷積 |
| 04 | Compute Particles | Compute/粒子模擬 | WebGPU only | compute pipeline、storage buffer、readback |

範例 01、02 同時提供 GLSL 與 WGSL 兩份原始碼,作為抽象層跨 API 的證明。

## 5. 資料流

1. App 啟動 → 偵測 WebGPU/WebGL2 能力 → 預設選擇可用的 renderer。
2. registry 收集所有 `ShaderExample` → 填入選單(標示支援 API)。
3. 使用者選範例 → App 依 renderer 取對應 `sources` → `renderer.compile()`。
4. `controls.ts` 依 uniform schema 生成 lil-gui → 使用者調整即時 `setUniform`。
5. RAF 迴圈:更新 `FrameState` → `setTexture`(若有)→ `render()`。
6. compute 範例:每幀執行 compute pass → 用結果 storage buffer 餵給 render pass。

## 6. 錯誤處理

- shader 編譯失敗:解析 GL/WebGPU 錯誤訊息,於 UI 主控台顯示行號與原文;不崩潰整個 App。
- WebGPU 初始化失敗:降級到 WebGL2;若範例為 webgpuOnly,顯示提示。
- 貼圖載入失敗:顯示錯誤並以佔位貼圖續行。
- 所有外部輸入(貼圖 URL、使用者調整值)在邊界驗證。

## 7. 測試策略

- **單元測試 (Vitest)**:registry 註冊與去重、uniform schema 解析與預設值、color/math 工具函式。純邏輯目標覆蓋率 80%。
- **Smoke 測試 (Playwright headless)**:逐一載入每個範例,驗證能成功編譯、canvas 輸出非全空、無 console error。
- **視覺回歸(可選)**:固定 `iTime` 對每個範例截圖比對。

視覺工具不對 UI/渲染強套 80% 行覆蓋率;以 smoke + 視覺回歸為主要訊號,純邏輯模組才計入覆蓋率門檻。

## 8. 擴充情境(驗證設計)

新增一個「Voronoi 動畫」範例的步驟:
1. 建立 `examples/05-voronoi/`。
2. 寫一個 `index.ts` export `ShaderExample`(填 metadata、GLSL/WGSL sources、uniform schema)。
3. 完成 — 自動出現在選單與控制面板,無需改動 core 或 UI。

若此情境需要修改 core/UI,代表抽象邊界設計有誤,需回頭修正。
