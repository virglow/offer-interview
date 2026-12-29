<p align="center">
  <img src="./docs/cover.svg" width="100%" alt="offer-interview · 把面经变成能复述的复习卡">
</p>

<p align="center">
  <strong>面向 Java 后端与 AI 应用开发的中文面试 Skill</strong><br>
  记忆主线 · 口述答案 · 3～6 个自测得分点
</p>

<p align="center">
  <a href="#安装">安装</a> · <a href="#试一道题">试一道题</a> · <a href="#常用提示词">提示词</a> · <a href="#接入-offerforge">OfferForge</a> · <a href="#参考资料">资料</a>
</p>

## 安装

在终端执行下面的命令，把技能装到当前用户的 [Codex 技能目录](https://developers.openai.com/codex/skills/)。

```sh
git clone https://github.com/virglow/offer-interview.git "$HOME/.agents/skills/offer-interview"
```

打开 Codex 新会话，输入 `$offer-interview` 选择技能。生成复习卡可以独立使用。已有同名技能时，先检查本地修改，避免重复安装。

<details>
<summary>只在一个项目中使用，或更新已安装的版本</summary>

在项目根目录安装到当前项目。与上面的用户级安装任选一种。

```sh
git clone https://github.com/virglow/offer-interview.git .agents/skills/offer-interview
```

更新通过第一条命令安装的用户级版本。

```sh
git -C "$HOME/.agents/skills/offer-interview" pull --ff-only
```

</details>

## 试一道题

把下面的提示词发给 Codex，先生成一张复习卡。

```text
$offer-interview 只预览，不写入题库。
什么是缓存击穿？如何解决？给我精简版。
```

> **记忆主线**<br>
> 热点 Key 失效 → 并发回源 → 数据库压力骤增 → 控制缓存重建

先试着用这四个提示讲一遍，再展开对照。

<details>
<summary><strong>查看口述答案和 5 个得分点</strong></summary>

缓存击穿是指一个热点 Key 失效后，大量请求同时访问数据库，导致数据库压力骤增。

**互斥锁**让一个线程负责查询数据库并重建缓存，其他线程等待后重试。**逻辑过期**保留旧值，由一个线程异步刷新，其他请求先读取旧值。前者需要等待，后者需要业务允许短暂读到旧数据。

| 自测 | 得分点 |
| :---: | --- |
| 01 | 触发条件是单个热点 Key 失效 |
| 02 | 并发请求同时回源，数据库压力骤增 |
| 03 | 互斥锁限制并发重建 |
| 04 | 逻辑过期允许刷新期间读取旧值 |
| 05 | 能根据等待成本与数据新鲜度选择方案 |

**追问**　拿到锁后，为什么还要再查一次缓存？

等待期间，其他线程可能已经完成重建。再次查询可以避免重复回源。

[阅读完整示例与 CAS 的 ABA 问题](./references/examples.md) · [查看得分点设计](./references/scoring-points.md)

</details>

## 常用提示词

**把多种问法归并成复习卡**

```text
$offer-interview 只预览。按考点归并下面的问题，列出每个原问法对应的卡片。
1. 热点缓存失效时怎么保护数据库？
2. 如何解决缓存击穿？
3. 缓存穿透和缓存击穿有什么区别？
```

**准备 AI 项目追问**

```text
$offer-interview 根据我附上的项目笔记，整理「RAG 召回结果不相关时怎么排查」。
只用笔记里的证据。把已经实现的措施和后续建议分开，给出两个可能的追问。
```

**查漏或改写旧题**

```text
$offer-interview 只读检查题库里的 MySQL 事务题。
按已覆盖、部分覆盖、缺题分组。部分覆盖的题请给出原题号和漏掉的条件。
```

```text
$offer-interview 只修改指定题目的答案，压缩到 150 字左右。
保留题号、得分点及顺序、状态和全部复习记录。题号见下方。
```

## 接入 OfferForge

在已有的 [OfferForge](https://github.com/zaughterCoding/OfferForge) 工作区打开 Codex。确认数据目录有 `workspace.json`，并且配置指向已有的题库和帖子 Markdown。空题库先建好分类标题。

> [!IMPORTANT]
> 在 OfferForge 工作区直接发送 `$offer-interview` 加面经或题目，会触发入库。只想看效果，请明确写「只预览，不写入」。技能不会主动提交或推送。若本地伴侣已开启自动同步，文件修改可能被同步到数据仓库。

把下方占位内容换成自己的面经。

```text
$offer-interview 导入以下面经，重复题只补来源和原问法。
面试日期：<实际日期，如无可省略此行>
帖子标题：<公司或场次>
<粘贴面经正文>
```

| 遇到的情况 | 处理方式 |
| --- | --- |
| 新题 | 按现有分类分配题号，写入记忆主线、答案和得分点 |
| 已有题 | 保留原答案和复习记录，同一帖子多次问到只计一次 |
| 手撕代码 | 仅收录 [LeetCode Hot 100](https://leetcode.cn/studyplan/top-100-liked/) 之外的题，等价改写也跳过，暂时无法确认的题单列待核 |
| 缺少面试日期 | 用导入日并标注「导入日期」，可在导入前补充真实日期 |

默认的 `questions/knowledge.md` 保存题卡，`questions/posts.md` 记录原问法并链接到相应题号。实际路径由工作区配置决定。导入后核对新增题号、匹配结果及待核项。

<details>
<summary>写入脚本需要什么环境？</summary>

`scripts/import_post.cjs` 需要在可信的 OfferForge 源码根目录运行，使用该项目的 Node.js、TypeScript 依赖和 `src/core` 中的解析器与写入器。仅安装本 Skill 无法单独运行这个脚本。

通常由助手生成内部计划，先预演再写入。脚本只在传入 `--apply` 时写入。语义去重、核对 Hot 100 及判断答案是否正确由助手负责。不同 OfferForge 版本的写入器可能存在差异，首次接入建议先预览。

[伴学导入流程和计划样例](./references/companion-import.md) · [Markdown 字段与复习历史保护](./references/offerforge-format.md)

</details>

## 参考资料

默认查阅 [二哥 Java](https://javabetter.cn/) 和 [小林 coding](https://xiaolincoding.com/)，也可以要求「只用我提供的材料」。网页检索取决于助手的联网能力。引用时区分学习资料和真实面经，只有真实面经计入出现次数。

<details>
<summary>可选 · 配置本地 PDF 和 ZIP 笔记</summary>

仓库不包含第三方资料。可以提供自己的 PDF 或含 Markdown 的 ZIP，例如月如风八股文、Java-for-job。向助手提供路径即可，也可在启动 Codex 前设置 `OFFER_INTERVIEW_PDF`、`OFFER_INTERVIEW_ZIP`。缺少某份资料时使用其余可用来源。

在技能目录运行下列命令。结构校验和 ZIP 检索使用 Python 3.9+ 标准库，PDF 检索还需要 `pypdf`。请把示例文件名换成本机路径。

```sh
python -X utf8 scripts/find_local_sources.py --only zip --zip "notes.zip" 缓存击穿
python -m pip install pypdf
python -X utf8 scripts/find_local_sources.py --only pdf --pdf "interview.pdf" MVCC
```

[阅读资料核对与分歧处理方法](./references/source-synthesis.md)

</details>

<details>
<summary>可选 · 用随仓库提供的示例校验题卡格式</summary>

在技能目录执行以下命令。示例使用虚构来源，可以直接运行。

```sh
python -X utf8 scripts/validate_questions.py docs/example-card.md
```

预期结果为 `1 题 | 0 个问题`。校验器检查题号、锚点、字段与答案格式。技术正确性和资料引用仍需核对。

</details>

---

[技能入口](./SKILL.md) · [题型拆解](./references/question-types.md) · [口述答案写法](./references/answer-writing.md) · [记忆主线](./references/memory-design.md) · [质量检查](./references/quality-check.md)
