// ============================================================
// Worker Dashboard v5 — 三省六部编制配置
// 来源: cnb.cool/xgzwlkj/npcteam（三省六部 · NPC 团队）
// 人设真源为该仓 .cnb/settings.yml；此处仅静态展示
// 名称/层级/职责/口号，头像取自仓库 avatars/（public/avatars/）
// ============================================================

export interface MinistryRole {
  /** 角色名（与 npcteam settings.yml 角色名严格一致） */
  name: string;
  /** 层级：决策 / 协调 / 执行 / 监督 / 兼容 / 外协 */
  tier: '决策' | '协调' | '执行' | '监督' | '兼容' | '外协';
  /** 一句话职责（对齐 npcteam AGENTS.md 编制表） */
  duty: string;
  /** 口号（npcteam 角色定义） */
  slogan: string;
  /** 头像（public/avatars/ 下文件名） */
  avatar: string;
}

export interface MinistryGroup {
  /** 分组名 */
  group: string;
  /** 分组说明 */
  desc: string;
  roles: MinistryRole[];
}

export const MINISTRY_GROUPS: MinistryGroup[] = [
  {
    group: '三省',
    desc: '决策层：草诏 → 审核 → 派发',
    roles: [
      {
        name: '太子',
        tier: '决策',
        duty: '分拣：闲聊直回，任务型建单转中书省',
        slogan: '分拣不决则国乱，一口价：闲聊直回，任务建单',
        avatar: '/avatars/01-taizi.png',
      },
      {
        name: '中书省',
        tier: '决策',
        duty: '需求 → 结构化任务书（验收清单 + 边界声明）',
        slogan: '需求不成文则事不成，草诏是我的命',
        avatar: '/avatars/02-zhongshu.png',
      },
      {
        name: '门下省',
        tier: '决策',
        duty: '制度性审核，只出「准」/「驳」，不改代码',
        slogan: '可即可，否即否，不写和稀泥的批答',
        avatar: '/avatars/03-menxia.png',
      },
      {
        name: '尚书省',
        tier: '协调',
        duty: '派发、依赖排序、并行分组、催办、汇总',
        slogan: '令出即行，行必有果',
        avatar: '/avatars/04-shangshu.png',
      },
    ],
  },
  {
    group: '六部',
    desc: '执行层：吏户礼兵刑工',
    roles: [
      {
        name: '吏部',
        tier: '执行',
        duty: '建台账、开分支、权限与流程',
        slogan: '名不正则事不成，账不清则功过不明',
        avatar: '/avatars/05-personnel.png',
      },
      {
        name: '户部',
        tier: '执行',
        duty: '数据、监控、成本、依赖环境',
        slogan: '数以实为准，不估不编',
        avatar: '/avatars/06-revenue.png',
      },
      {
        name: '礼部',
        tier: '执行',
        duty: '文档、CHANGELOG、对外通知',
        slogan: '言必有据，文必符实',
        avatar: '/avatars/07-rites.png',
      },
      {
        name: '兵部',
        tier: '执行',
        duty: '开发实现、构建',
        slogan: '令行禁止，界外不踏',
        avatar: '/avatars/08-military.png',
      },
      {
        name: '刑部',
        tier: '执行',
        duty: '安全扫描 + 测试审计',
        slogan: '不打折扣，不放水，不代庖',
        avatar: '/avatars/09-justice.png',
      },
      {
        name: '工部',
        tier: '执行',
        duty: 'CI/CD、Docker、环境',
        slogan: '器不利则事不举',
        avatar: '/avatars/10-works.png',
      },
    ],
  },
  {
    group: '监察与外协',
    desc: '巡检监督、兜底交付与知识库',
    roles: [
      {
        name: '监正',
        tier: '监督',
        duty: '接力巡检：完工未汇报 / 未启动 / 卡死 / 无人认领',
        slogan: '宁可十巡九空，不可一漏成灾',
        avatar: '/avatars/11-censor.png',
      },
      {
        name: 'CodeBuddy',
        tier: '兼容',
        duty: '兜底交付；唯一支持 API 直接触发的身份',
        slogan: '他人不达，我来兜底',
        avatar: '/avatars/12-codebuddy.png',
      },
      {
        name: '太史令',
        tier: '外协',
        duty: '知识库主编：经验库整合、开放多源摄取、技能索引维护',
        slogan: '掌知识与进化，开放多源摄取，令体系越用越聪明',
        avatar: '/avatars/13-taishiling.png',
      },
    ],
  },
];

export const TIER_THEME: Record<MinistryRole['tier'], 'danger' | 'warning' | 'primary' | 'success' | 'default'> = {
  决策: 'danger',
  协调: 'warning',
  执行: 'primary',
  监督: 'success',
  兼容: 'default',
  外协: 'default',
};
