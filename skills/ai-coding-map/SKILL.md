---
name: ai-coding-map
description: Build and maintain a project mind map in the local AI Work Map. Use when the user asks to organize project context, requirements, stakeholders, meetings, development, and materials in one visual map, or asks Codex to report its live coding position in that map.
---

# 项目工作地图

以项目名为中心，从原件、已确认信息和实际活动归纳分支。有内容才建节点。单人项目如果只有试玩意见，记录为反馈；确有参与人员或会议材料时才建立对应分支。按玩家流程、系统或历史阶段组织时，优先沿用用户已选的分类。把需求、决策依据和资料挂到实际使用位置，其他位置用关联指向原件。详见 [地图字段与例子](references/map.md)。

1. 确认本次任务的项目根目录。在本地需要画布时，运行 `node "<此 skill 的目录>/scripts/workmap.mjs" connect "<项目根目录>"`。它会保留已有的 `work-map.json`，初始化缺失的地图，并返回项目总控和稳定的 `/p/<项目简称>/` 链接。开工前给用户项目链接。用 `--slug <英文简称>` 指定尚未登记的项目名。仅维护地图数据时，追加 `--init-only`。
2. 已有项目第一次接入时，从发布记录、Git 历史、原始文档、验收记录及可访问的相关对话回填。若项目改过名、迁过目录或从旧项目分出，查前身、迁移记录和旧版本，区分已经交付的旧方向和继续维护的主线。按版本或阶段整理历史，在对应模块内标出有证据的已完成工作，并把决定、截图和原件连到节点。已经存在的地图从当前任务接着维护。用户要求、AI 建议和已验证结论各有自己的节点或明确标识。缺少信息时标为待细化。私人内容和凭据留在原处。
3. 动手前定位到这次实际要改的最具体节点。运行 `node "<此 skill 的目录>/scripts/workmap.mjs" mark "<地图完整路径>" "<节点 ID 或唯一名称>"`。切换到另一项实际工作时再次报位。验证完成后，用同一脚本的 `complete "<地图完整路径>" "<节点 ID 或唯一名称>" "<完成记录 JSON 文件>"` 一并写入完成状态、当时的输入、实际输出和完成依据。保留尚未验收的边界。历史回填时，原话缺失就注明来源或未找到。
4. 用 `weight: "core"` 标交付主线，用 `weight: "opt"` 标局部优化。用户要求切回主线时，找到他们指明的节点，先报位，再优先推进它。用 `check "<地图完整路径>"` 检查关联和附件问题。

预览受本机权限限制时，可以继续维护地图文件并说明当前同步状态。命令 `where` 可核对报位。多人协作时，协调谁更新共同的当前位置，避免替其他人报位。
