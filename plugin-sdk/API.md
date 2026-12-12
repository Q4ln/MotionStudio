# Motion Studio 用户插件 SDK 1

在系统设置的插件页开启开发者模式。创建模板，或加载已有项目目录。授权后打开插件，默认先用模拟数据检查。项目修改后可在插件页刷新，或开启自动热刷新。修改清单后重新加载目录并审核权限。打包只包含下列四个 UTF-8 文件，不包含日志、存储、SDK 文档或其他文件。选择“安装用户插件”导入生成的 .msplugin。

- manifest.json 必须包含 id、name、version、sdkVersion、entry、permissions，可选 author、description。ID 由小写字母开头的段以点连接，每段可包含小写字母、数字和短横线。请使用唯一 ID。示例
  {"id":"local.my-plugin","name":"My Plugin","version":"1.0.0","sdkVersion":1,"entry":"index.html","permissions":["input.read"]}
- index.html 是静态布局片段。支持 div section header main footer h1 h2 h3 p span strong small label button output pre canvas br。属性仅限 id、class、canvas 的 width 和 height。ID 以字母开头，后续使用字母、数字、下划线和短横线。最多 200 个元素，画布不超过 4 个、每个不超过 1024 × 768。使用 MS.ui 绑定按钮和修改文本。
- style.css 使用单一类名、ID 或标签选择器。支持 color、background-color、font-size、font-weight、text-align、display、gap、padding、margin、border、border-radius、width、height、max-width、flex-wrap、align-items、justify-content。值使用普通名称、数字、百分比、px、em 或十六进制颜色。不可使用 URL、嵌套规则或外部资源。
- main.js 在独立 QuickJS 环境中运行。使用同步 JavaScript 和回调。没有浏览器 DOM、网络、文件、原生接口、定时器和模块导入。请使用下方 API。脚本不要忙等。运行内存上限 16 MiB，初始化和每帧均有时间限制。停止或关闭视图会销毁实例。

## 只读订阅

MS.onFrame(fn) 每个界面帧回调，返回取消订阅函数。约 30 Hz，非原始传感器流。权限不足时字段缺失，断开、待机或数据过期时为 null。不要将界面数据用于精密采样或映射。真实模式下请先在设备输入中开始观察输入。所有示例可切换模拟模式。切换模式会重启脚本。

- device.read 可读取 MS.device.current() 和 MS.device.subscribe(fn)。只提供当前活动手柄的名称、硬件能力和按键列表。
- input.read 可使用 MS.input.subscribe(fn) 和 MS.input.onButtonDown(fn)。摇杆范围 -1 到 1，向下为正 Y。扳机 0 到 1。buttons 是 south、east、west、north 等名称到布尔值的字典。按下事件按显示帧之间的变化计算，可能遗漏短按。
- motion.read 可使用 MS.motion.subscribe(fn)。gyro 单位 °/s，accel 单位 g，orientation 顺序 xyzw。姿态和加速度可能为空。
- storage.local 可通过 MS.storage.get(key, fallback)、set(key, value)、remove(key) 保存 JSON 数据。总上限 64 KiB。宿主合并写入，每个插件独立存储。模拟模式仅用临时数据。卸载时清除存储，源码目录保留。

## 绘图与日志

MS.ui.text(id, value) 更新文字。MS.ui.onClick(id, fn) 注册按钮，返回取消函数。MS.ui.draw(id, shapes) 替换一幅画布的内容。每条命令是数组，颜色使用十六进制。例如 [["line",0,0,120,110,"#778899",2],["circle",50,50,9,"#35bb99"],["rect",10,8,32,24,"#124488"],["text",20,40,"Hello","#ffffff",14]]。每次更新最多 512 条命令。console.log / warn / error 记录日志。详细类型见 ms-plugin.d.ts。
