import { Injectable, inject } from '@angular/core';
import { DataService } from '../services/data.service';
import { SettingsService } from '../services/settings.service';
import { Snapshot } from '../accounting/snapshot';
import { clientProfitability, daysLate, monthSeries, outstandingInvoices, overdueInvoices, projectProfitability, serviceProfitability, summary, unpaidExpenses } from '../accounting/metrics';
import { analyze, baseline } from '../intelligence/analyzer';
import { EXPENSE_CATEGORIES, optionLabel } from '../constants/options';
import { addMonths, monthsList, startOfMonth } from '../utils/date';
import { round2 } from '../utils/money';
import { GeminiClient } from './gemini.client';

export interface AiRecommendation {
  title: string;
  severity: 'high' | 'medium' | 'low' | 'good';
  detail: string;
  evidence: { label: string; value: string }[];
  action: string;
}

export interface AiRecommendations {
  headline: string;
  recommendations: AiRecommendation[];
}

export interface AiFinanceAnswer {
  answer: string;
  figures: { label: string; value: string }[];
  followUps: string[];
}

export interface FinanceTurn {
  q: string;
  a: AiFinanceAnswer;
}

/**
 * المساعد المالي بـ Gemini.
 * كل الأرقام بتتحسب هنا من الدفاتر (نفس حسابات التقارير)، و Gemini بيحلّلها ويقترح ويجاوب.
 * Gemini مابيحسبش من الصفر، فالأرقام اللي بيقولها مبنية على ملخص حقيقي من داتاك.
 */
@Injectable({ providedIn: 'root' })
export class FinanceAiService {
  private readonly data = inject(DataService);
  private readonly settings = inject(SettingsService);
  private readonly gemini = inject(GeminiClient);

  async recommendations(signal?: AbortSignal): Promise<AiRecommendations> {
    const brief = await this.brief();
    const raw = await this.gemini.generateJson<any>(
      this.basePrompt(brief) +
        `

TASK: Give the owner the most valuable financial recommendations right now.
Return ONLY JSON:
{"headline": string, "recommendations": [{"title": string, "severity": "high"|"medium"|"low"|"good", "detail": string, "evidence": [{"label": string, "value": string}], "action": string}]}
- 4 to 8 recommendations, most important first. "good" = something going well worth keeping.
- detail: 1-3 sentences explaining WHY, citing the numbers.
- evidence: the exact figures from DATA you used (with EGP / %).
- action: one concrete next step (who / what / how much / when).
- Look for: cash runway risk, overdue receivables to chase (name the clients), unprofitable clients/services, pricing vs. cost, expense categories growing, payroll vs. revenue, dependency on few clients, months with losses, profit target gap, idle capacity.`,
      [{ text: 'Analyze my agency finances and give recommendations.' }],
      signal,
    );
    return {
      headline: String(raw?.headline || ''),
      recommendations: (Array.isArray(raw?.recommendations) ? raw.recommendations : []).map((r: any) => ({
        title: String(r?.title || ''),
        severity: ['high', 'medium', 'low', 'good'].includes(r?.severity) ? r.severity : 'medium',
        detail: String(r?.detail || ''),
        evidence: Array.isArray(r?.evidence) ? r.evidence.map((e: any) => ({ label: String(e?.label || ''), value: String(e?.value || '') })) : [],
        action: String(r?.action || ''),
      })),
    };
  }

  async ask(question: string, history: FinanceTurn[], signal?: AbortSignal): Promise<AiFinanceAnswer> {
    const brief = await this.brief();
    const past = history
      .slice(0, 6)
      .reverse()
      .map((t) => `Q: ${t.q}\nA: ${t.a.answer}`)
      .join('\n\n');
    const raw = await this.gemini.generateJson<any>(
      this.basePrompt(brief) +
        `

TASK: Answer the owner's question like a sharp CFO who knows this agency.
Return ONLY JSON: {"answer": string, "figures": [{"label": string, "value": string}], "followUps": string[]}
- answer: clear and direct, a few short paragraphs or "- " bullet lines. Give a recommendation, not just numbers.
- figures: the key numbers you used (from DATA), formatted with EGP / %.
- followUps: 2-3 useful next questions the owner could ask.
- If DATA does not contain what is needed, say exactly what is missing and how to record it in the system.`,
      [{ text: (past ? 'Previous conversation:\n' + past + '\n\n' : '') + 'Question: ' + question }],
      signal,
    );
    return {
      answer: String(raw?.answer || ''),
      figures: Array.isArray(raw?.figures) ? raw.figures.map((f: any) => ({ label: String(f?.label || ''), value: String(f?.value || '') })) : [],
      followUps: Array.isArray(raw?.followUps) ? raw.followUps.map(String).slice(0, 3) : [],
    };
  }

  private basePrompt(brief: Record<string, any>): string {
    return `You are the AI financial advisor inside BENZED OS, the management system of a digital marketing & software agency in Egypt. Currency: EGP.
Write everything in Egyptian Arabic (keep financial terms like cash flow, margin, runway in English when natural).
Rules:
- Base every number on DATA below. Never invent figures. If you estimate or project, say it is an estimate and show the math briefly.
- Revenue / expenses are accrual (from the ledger). cashBasis = actual cash in/out.
- Be specific: name clients, invoices, services and amounts.
- Be honest about data quality (e.g. few months of history, unlinked expenses).

DATA:
${JSON.stringify(brief)}`;
  }

  /** ملخص مالي مضغوط من الدفاتر (بيتبعت لـ Gemini بدل الداتا الخام) */
  private async brief(): Promise<Record<string, any>> {
    const s: Snapshot = await this.data.snapshot();
    const target = await this.settings.get<number>('profitTarget', 0);
    const cur = s.today.slice(0, 7);
    const months = monthsList(addMonths(cur, -11), cur);
    const series = monthSeries(s, months).filter((p) => p.revenue || p.expenses || p.cashIn || p.cashOut);
    const clientName = new Map(s.clients.map((c) => [c.id, c.name]));
    const ytdFrom = cur.slice(0, 4) + '-01-01';
    const thisMonth = summary(s, startOfMonth(s.today), s.today);
    const year = summary(s, ytdFrom, s.today);
    const allTime = summary(s, s.setupDate || '2000-01-01', s.today);

    // المصروفات حسب التصنيف آخر 3 شهور
    const from3 = addMonths(cur, -2) + '-01';
    const byCat: Record<string, number> = {};
    for (const t of s.transactions) {
      if (t.voided || t.type !== 'expense' || t.date < from3) continue;
      const k = optionLabel(EXPENSE_CATEGORIES, t.category, 'en');
      byCat[k] = round2((byCat[k] || 0) + t.amount);
    }

    const pick = (rows: { name: string; revenue: number; cost: number; profit: number; margin: number }[], n: number) =>
      rows.slice(0, n).map((r) => ({ name: r.name, revenue: r.revenue, cost: r.cost, profit: r.profit, marginPct: round2(r.margin) }));

    const activeClients = s.clients.filter((c) => !c.archived && c.status === 'active');
    const b = baseline(s);
    return {
      today: s.today,
      monthlyProfitTarget: target || null,
      baselineLast3Months: b,
      thisMonth: compact(thisMonth),
      yearToDate: compact(year),
      sinceStart: { ...compact(allTime), initialCapital: allTime.initialCapital, additionalCapital: allTime.additionalCapital, withdrawals: allTime.withdrawals },
      monthly: series,
      expensesByCategoryLast3Months: byCat,
      receivables: {
        outstandingTotal: round2(outstandingInvoices(s).reduce((a, i) => a + (i.total - i.amountPaid), 0)),
        overdue: overdueInvoices(s)
          .map((i) => ({ invoice: i.number, client: clientName.get(i.clientId) || '', remaining: round2(i.total - i.amountPaid), daysLate: daysLate(i, s.today) }))
          .sort((a, c) => c.remaining - a.remaining)
          .slice(0, 15),
      },
      unpaidExpenses: unpaidExpenses(s).map((t) => ({ description: t.description || t.category, amount: t.amount, date: t.date })).slice(0, 15),
      clientProfitability: pick(clientProfitability(s), 15),
      projectProfitability: pick(projectProfitability(s), 10),
      serviceProfitability: pick(serviceProfitability(s), 10),
      team: { activeEmployees: s.employees.filter((e) => !e.archived && e.employmentStatus !== 'terminated').length, monthlyPayroll: b.payroll },
      clients: { active: activeClients.length, total: s.clients.filter((c) => !c.archived).length },
      projects: s.projects.filter((p) => !p.archived && (p.status === 'active' || p.status === 'planning')).map((p) => ({ name: p.name, client: clientName.get(p.clientId) || '', budget: p.budget, deadline: p.deadline })).slice(0, 20),
      ruleBasedFindings: analyze(s, target).map((i) => ({ severity: i.severity, title: i.title.en, message: i.message.en })),
    };
  }
}

function compact(x: ReturnType<typeof summary>) {
  return {
    revenue: x.revenue,
    expenses: x.expenses,
    net: x.net,
    marginPct: round2(x.margin),
    cashBalance: x.cashBalance,
    receivable: x.receivable,
    payable: x.payable,
    burnPerMonth: x.burn.value,
    runwayMonths: x.runway,
    cashBasis: x.cashBasis,
  };
}
