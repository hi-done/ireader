# 项目结构与职责

```text
src/
  app/                    应用外壳、路由、主题、全局样式
  features/
    reader/
      ReaderView.vue      路由入口：加载元数据、按格式分发、统一阅读计时
      canvas/             PDF、CBZ、MOBI 的视图、控制器和渲染管线
      epub/               EPUB 视图、导航控制器和引擎适配
        engine/           文档加载、图片适配、位置换算、诊断、兼容补丁
      animation/          翻页策略、卷曲动画与冻结帧
      components/         阅读器展示组件
      composables/        AI 菜单、书单导航、会话等生命周期接线
      model/              会话队列、跨页计算、纵向布局与输入策略
      diagnostics/        清晰度和像素采样
      stores/             当前书籍、阅读位置和阅读设置
    library/              文库视图、图书与合集操作、封面队列
    ai/                   AI 配置、翻译记录与裁图
    reading-stats/        阅读计时、统计和图表
    settings/             应用设置与更新展示
  shared/
    ui/                   通用菜单、提示及界面交互工具
    ipc/                  渲染层 IPC 解包与载荷转换
    platform/             全屏与窗口截图适配
    i18n/                 翻译词典和本地化格式
electron/
  ipc/                    按领域注册的 IPC 处理器、统一 Result 包装
  services/               主进程业务服务、文件格式处理、更新
  db/                     数据库初始化及 repositories
shared/
  types.ts                主进程与渲染进程共用的数据类型
  ipcContract.ts          IPC 通道的参数元组与返回类型
```

## 依赖约定

- `app` 负责组合各功能，功能组件不反向依赖 `app`。
- 功能专属的组件、状态和工具放在所属 `features` 中。只有跨功能且无业务状态的代码放入 `src/shared`。
- 视图负责模板、组件绑定和展示样式。控制器负责响应式接线；渲染、导航、文件格式适配有独立模块。
- 引擎内部直接依赖同目录模块；`epub/epub.ts` 是外部调用入口，避免内部模块反向导入入口形成循环。
- 测试与被测模块放在一起，迁移模块时同时迁移测试。
- 根目录 `shared` 不能依赖 Electron API 或 Vue，确保两端可以共用类型契约。

## 阅读生命周期

`ReaderView` 在文库元数据就绪后挂载一种格式阅读器，统计入口只有一处。格式切换时，由各阅读器释放自己的事件、动画、文档和缓存。

`createBookSession` 按资源（Pinia store）串行执行打开和收尾。后续请求会跳过尚未开始的旧请求；每个异步阶段通过 `isCurrent()` 判断能否继续更新界面。一次打开失败后队列仍可继续工作。卸载时既立即释放现有资源，也在在途打开结束后再收尾，重新挂载的阅读器等待该收尾完成。

Canvas 渲染管线负责位图缓存、串行渲染和邻页预取；Canvas 导航控制器负责快照、连翻和滑块动画。EPUB 导航控制器负责导航队列、冻结帧和滑块跳转。展示控制器分别组合这些模块。

## IPC 修改流程

新增或修改 invoke 通道时，先更新 `shared/ipcContract.ts`，再修改对应领域处理器和 preload。处理器统一通过 `handle()` 注册，preload 统一通过 `invoke()` 调用，两端均检查参数和返回类型。运行期输入校验仍由处理器和业务服务负责；TypeScript 类型不会替代输入校验。

## 验证命令

```sh
npm run typecheck
npm run test
npm exec vite build
```

最后一个命令构建渲染进程、主进程和 preload，不生成安装包。需要安装包时运行 `npm run build`。
