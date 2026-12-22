import { prisma } from "./prisma.js";
import { hashPin } from "./auth.js";
import { isWeekend } from "./academyDays.js";
import { recomputeAttendancePctMany } from "./attendance.js";
import { bootstrapPortalUsers } from "./bootstrapUsers.js";
import { ensureDefaultFeePackages, monthLabelFromDate, refreshStudentFeeState } from "./feeSync.js";
import { DEMO_LOGINS, DEMO_PIN } from "./demo.js";

const DAY = 86400000;
const ATTENDANCE_WINDOW_DAYS = 60;

/** Deterministic random numbers so every fresh demo database looks the same. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function dayStart(d: Date) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function isoDay(d: Date) {
  return d.toISOString().slice(0, 10);
}

function addDays(d: Date, n: number) {
  return new Date(d.getTime() + n * DAY);
}

/** Nearest weekday at or after the date (or before, with step -1). */
function weekday(d: Date, step = 1) {
  let out = d;
  while (isWeekend(out)) out = addDays(out, step);
  return out;
}

const COACHES = [
  { name: "Rahul Menon", phone: DEMO_LOGINS.coach.phone, specialty: "Head Coach", salary: 85000, head: true },
  { name: "Vikram Rathore", phone: "9000000003", specialty: "Batting Coach", salary: 60000 },
  { name: "Imran Qureshi", phone: "9000000004", specialty: "Fast Bowling Coach", salary: 55000 },
  { name: "Sanjay Pillai", phone: "9000000005", specialty: "Spin Bowling Coach", salary: 50000 },
  { name: "Anita Desai", phone: "9000000006", specialty: "Fielding Coach", salary: 45000 },
  { name: "Karan Mehta", phone: "9000000007", specialty: "Strength & Conditioning", salary: 48000 },
];

const BATCHES = [
  { name: "High Performance", ageGroup: "Open (HP)", time: "6:00 - 8:30 AM", venue: "Main Ground", capacity: 12, fee: 15000, coach: 0, size: 12, ages: [16, 19] },
  { name: "U-16 Elite", ageGroup: "Under 16", time: "5:00 - 7:30 PM", venue: "Ground A", capacity: 14, fee: 12000, coach: 2, size: 12, ages: [14, 15] },
  { name: "U-14 Development", ageGroup: "Under 14", time: "4:30 - 6:30 PM", venue: "Ground B", capacity: 16, fee: 10000, coach: 1, size: 14, ages: [12, 13] },
  { name: "U-12 Foundation", ageGroup: "Under 12", time: "4:00 - 5:30 PM", venue: "Ground A", capacity: 16, fee: 8000, coach: 3, size: 14, ages: [9, 11] },
];

const FIRST_NAMES = [
  "Arjun", "Vihaan", "Reyansh", "Ishaan", "Kabir", "Advait", "Ayaan", "Krish", "Dhruv", "Atharv",
  "Rohan", "Aditya", "Shaurya", "Yash", "Pranav", "Anaya", "Saanvi", "Kiara", "Myra", "Aadhya",
  "Siddharth", "Nikhil", "Varun", "Tanish", "Om", "Rudra", "Parth", "Harsh", "Laksh", "Dev",
  "Riya", "Navya", "Aryan", "Neel", "Samar", "Veer", "Hriday", "Kian", "Arnav", "Zoya",
  "Manav", "Tejas", "Ritvik", "Ansh", "Aarush", "Mihir", "Ved", "Sahil", "Kunal", "Jai",
];
const SURNAMES = [
  "Iyer", "Reddy", "Nair", "Gupta", "Patel", "Kulkarni", "Joshi", "Rao", "Verma", "Kapoor",
  "Banerjee", "Chopra", "Malhotra", "Bhat", "Shetty", "Agarwal", "Saxena", "Pandey", "Mishra", "Kumar",
];
const PARENT_FIRST = [
  "Rajesh", "Suresh", "Amit", "Sunil", "Manoj", "Deepak", "Anil", "Ravi", "Sameer", "Vivek",
  "Neha", "Pooja", "Kavita", "Meera", "Sneha", "Anjali", "Rakesh", "Ashok", "Nitin", "Gaurav",
];
const ROLES = ["Batter", "Fast bowler", "Spin bowler", "All-rounder", "Wicket-keeper batter"];
const MEDICAL = [
  "Mild asthma, carries an inhaler",
  "Recovering from a left ankle sprain",
  "Lactose intolerant",
  "Wears prescription sports glasses",
];
const NOTES = [
  "Excellent footwork against spin today. Keep working on playing late.",
  "Run-up is more rhythmic this week. Release point still drifting wide.",
  "Needs to call louder between the wickets. Two near run-outs in the match sim.",
  "Great attitude in fielding drills. Dives are cleaner on both sides.",
  "Bat speed improved after the strength block. Front-foot drive looks solid.",
  "Fitness test: yo-yo level up by 0.6 since last month.",
  "Struggled with the short ball in nets. Added extra throwdowns on Thursday.",
  "Leadership shown as stand-in captain in the practice game.",
  "Wrist position on the googly is much better. Ready for match overs.",
  "Missed two sessions this week. Please make sure recovery days are followed.",
  "Keeping gloves work is sharp. Work on standing up to medium pace.",
  "Death bowling yorkers landing 4 out of 6. Big improvement.",
];
const OPPONENTS = ["Royal Strikers CA", "Deccan Blasters", "Coastal Cricket Club", "Metro Titans", "Green Park XI", "Stallions Academy"];

/** Fill present / absent marks on weekdays that have no marks yet, up to today. */
export async function fillDemoAttendance() {
  const students = await prisma.student.findMany({ select: { id: true, batchId: true, joinDate: true } });
  if (!students.length) return 0;

  const today = dayStart(new Date());
  const windowStart = addDays(today, -ATTENDANCE_WINDOW_DAYS);
  const last = await prisma.attendanceRecord.findFirst({ orderBy: { date: "desc" }, select: { date: true } });
  let from = last ? addDays(dayStart(last.date), 1) : windowStart;
  if (from < windowStart) from = windowStart;

  const closures = await prisma.academyClosure.findMany({
    where: { date: { gte: from, lte: today }, scope: "academy" },
    select: { date: true },
  });
  const closed = new Set(closures.map((c) => isoDay(c.date)));
  const now = Date.now();

  const rows: { studentId: string; batchId: string | null; date: Date; status: string; note: string | null; createdAt: Date; updatedAt: Date }[] = [];
  for (let d = from; d <= today; d = addDays(d, 1)) {
    const iso = isoDay(d);
    if (isWeekend(iso) || closed.has(iso)) continue;
    for (const s of students) {
      if (s.joinDate && s.joinDate > d) continue;
      const h = hash(s.id);
      const rate = h % 9 === 0 ? 0.6 : 0.78 + (h % 20) / 100;
      const roll = rng(hash(s.id + iso))();
      const leave = roll > 0.985;
      const status = leave ? "leave" : roll < rate ? "present" : "absent";
      const at = Math.min(d.getTime() + 13 * 3600000 + (h % 50) * 60000, now - (h % 90) * 60000);
      rows.push({
        studentId: s.id,
        batchId: s.batchId,
        date: d,
        status,
        note: leave ? "Family function, informed the coach" : null,
        createdAt: new Date(at),
        updatedAt: new Date(at),
      });
    }
  }
  if (!rows.length) return 0;
  await prisma.attendanceRecord.createMany({ data: rows, skipDuplicates: true });
  await recomputeAttendancePctMany(students.map((s) => s.id));
  return rows.length;
}

/** Shared demo logins always sign in with the demo PIN and never ask for a PIN change. */
export async function ensureDemoLogins() {
  const pinHash = await hashPin(DEMO_PIN);
  const coach = await prisma.coach.findFirst({ where: { phone: DEMO_LOGINS.coach.phone } });
  for (const [role, login] of Object.entries(DEMO_LOGINS)) {
    const data = {
      pinHash,
      name: login.name,
      mustChangePin: false,
      pinChangedAt: new Date(),
      ...(role === "coach" && coach ? { coachId: coach.id } : {}),
      ...(role === "parent" ? { parentPhone: login.phone } : {}),
    };
    await prisma.user.upsert({
      where: { phone_role: { phone: login.phone, role } },
      create: { phone: login.phone, role, ...data },
      update: data,
    });
  }
}

async function seedRoster() {
  const r = rng(20261222);
  const pick = <T>(list: T[]) => list[Math.floor(r() * list.length)];
  const between = (a: number, b: number) => a + r() * (b - a);
  const round1 = (n: number) => Math.round(n * 2) / 2;

  await prisma.academy.create({
    data: {
      name: "TwinOxis Sports Academy",
      phone: "+91 90000 00000",
      address: "TwinOxis Sports Complex, Bengaluru",
      program: "High Performance Cricket",
    },
  });

  const coaches = [];
  for (const c of COACHES) {
    coaches.push(
      await prisma.coach.create({
        data: {
          name: c.name,
          phone: c.phone,
          specialty: c.specialty,
          salaryMonthly: c.salary,
          isHeadCoach: Boolean(c.head),
          initials: c.name.split(" ").map((p) => p[0]).join("").toUpperCase(),
          joinDate: new Date(Date.UTC(2023 + (coaches.length % 3), coaches.length * 2, 10)),
        },
      })
    );
  }

  await ensureDefaultFeePackages();
  const halfYear = await prisma.feePackage.findFirst({ where: { months: 6 } });

  const today = new Date();
  const thisMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  const months = Array.from({ length: 6 }, (_, i) => new Date(today.getFullYear(), today.getMonth() - 5 + i, 1));

  let n = 0;
  const studentsByBatch: string[][] = [];
  for (const b of BATCHES) {
    const batch = await prisma.batch.create({
      data: {
        name: b.name,
        ageGroup: b.ageGroup,
        schedule: "Mon - Fri",
        time: b.time,
        venue: b.venue,
        capacity: b.capacity,
        monthlyFee: b.fee,
        coachId: coaches[b.coach].id,
      },
    });
    const ids: string[] = [];
    for (let i = 0; i < b.size; i++, n++) {
      const demoParent = n < 2;
      const surname = demoParent ? "Sharma" : SURNAMES[(n * 7) % SURNAMES.length];
      const first = n === 0 ? "Aarav" : n === 1 ? "Diya" : FIRST_NAMES[(n * 11) % FIRST_NAMES.length];
      const age = Math.round(between(b.ages[0], b.ages[1]));
      const dob = new Date(Date.UTC(today.getFullYear() - age - 1, Math.floor(r() * 12), 1 + Math.floor(r() * 27)));
      const role = b.ages[1] <= 11 && r() < 0.4 ? "All-rounder" : pick(ROLES);
      const level = b.name === "High Performance" ? 1 : b.name === "U-16 Elite" ? 0.6 : 0.2;
      const score = (bias = 0) => Math.min(5, Math.max(1, round1(between(2.2, 3.8) + level + bias)));
      const bowler = role.includes("bowler") || role === "All-rounder";
      const pace = role === "Fast bowler" ? 1 : 0.85;
      const speedBase = (75 + (b.ages[0] - 9) * 7) * pace;
      const feeRates = { feeRate1: b.fee, feeRate3: b.fee - 500, feeRate6: b.fee - 1000, feeRate12: b.fee - 2000 };
      // About a third of students joined during the last few months, so revenue grows month on month.
      const startOffset = demoParent || r() > 0.35 ? 0 : 1 + Math.floor(r() * 4);
      const planMonths = months.slice(startOffset);
      const joinDate = startOffset
        ? new Date(Date.UTC(planMonths[0].getFullYear(), planMonths[0].getMonth(), 1 + Math.floor(r() * 5)))
        : new Date(Date.UTC(today.getFullYear(), today.getMonth() - 7 - Math.floor(r() * 18), 1 + Math.floor(r() * 27)));
      const student = await prisma.student.create({
        data: {
          name: `${first} ${surname}`,
          dob,
          age,
          parentName: demoParent ? DEMO_LOGINS.parent.name : `${PARENT_FIRST[(n * 3) % PARENT_FIRST.length]} ${surname}`,
          parentPhone: demoParent ? DEMO_LOGINS.parent.phone : `90000${String(10200 + n).padStart(5, "0")}`,
          role,
          feeAmount: b.fee,
          ...feeRates,
          batting: score(role.includes("Batter") || role.includes("keeper") ? 0.5 : 0),
          bowling: score(bowler ? 0.5 : -0.5),
          fielding: score(),
          fitness: score(),
          temperament: score(),
          joinDate,
          medicalNotes: r() < 0.12 ? pick(MEDICAL) : "None",
          bowlingSpeeds: bowler ? Array.from({ length: 5 }, () => Math.round(speedBase + between(-4, 6))) : undefined,
          batchId: batch.id,
        },
      });
      ids.push(student.id);

      // Fee history: a plan ending this month. Most families are paid up.
      const roll = r();
      const unpaid = demoParent ? (n === 1 ? 1 : 0) : roll < 0.78 ? 0 : roll < 0.94 ? 1 : Math.min(2, planMonths.length);
      const enrollment = await prisma.feeEnrollment.create({
        data: {
          studentId: student.id,
          packageId: planMonths.length === 6 ? halfYear?.id ?? null : null,
          packageName: planMonths.length === 6 ? "Half year" : `${planMonths.length}-month package`,
          months: planMonths.length,
          monthlyAmount: b.fee,
          totalAmount: b.fee * planMonths.length,
          startMonth: monthLabelFromDate(planMonths[0]),
          endMonth: monthLabelFromDate(planMonths[planMonths.length - 1]),
          status: "active",
        },
      });
      for (let m = 0; m < planMonths.length; m++) {
        const due = planMonths[m];
        const paid = m < planMonths.length - unpaid;
        const isCurrent = due.getTime() === thisMonth.getTime();
        const maxDay = isCurrent ? Math.max(1, Math.min(10, today.getDate())) : 10;
        const paidAt = new Date(due.getFullYear(), due.getMonth(), 1 + Math.floor(r() * maxDay), 10 + Math.floor(r() * 8), Math.floor(r() * 60));
        if (paidAt > today) paidAt.setTime(today.getTime() - 3600000);
        const recentlyDue = !paid && isCurrent && n % 3 === 0;
        const installment = await prisma.feeInstallment.create({
          data: {
            enrollmentId: enrollment.id,
            studentId: student.id,
            monthLabel: monthLabelFromDate(due),
            dueDate: recentlyDue ? new Date(Math.max(due.getTime(), today.getTime() - 3 * DAY)) : due,
            amount: b.fee,
            status: paid ? "paid" : "pending",
            paidAt: paid ? paidAt : null,
          },
        });
        if (paid) {
          await prisma.feePayment.create({
            data: {
              studentId: student.id,
              amount: b.fee,
              method: pick(["upi", "upi", "online", "cash", "cheque"]),
              month: monthLabelFromDate(due),
              note: `Fee received ${monthLabelFromDate(due)}`,
              paidAt,
              installmentId: installment.id,
            },
          });
        }
      }
      await refreshStudentFeeState(student.id);
    }
    studentsByBatch.push(ids);
  }

  // Closures: one past, one upcoming. Attendance skips the past one.
  const now = dayStart(new Date());
  await prisma.academyClosure.createMany({
    data: [
      {
        date: weekday(addDays(now, -12), -1),
        title: "Ground maintenance",
        reason: "Outfield re-laying at the main ground. No sessions for any batch.",
        type: "closure",
        createdById: coaches[0].id,
      },
      {
        date: weekday(addDays(now, 9)),
        title: "Inter-academy fixtures day",
        reason: "All batches travel for fixtures. Regular sessions resume the next day.",
        type: "other",
        createdById: coaches[0].id,
      },
    ],
  });

  const allIds = studentsByBatch.flat();
  for (let i = 0; i < 24; i++) {
    const studentId = allIds[(i * 5) % allIds.length];
    const created = new Date(Date.now() - Math.floor(between(1, 21)) * DAY - Math.floor(r() * 8) * 3600000);
    await prisma.coachNote.create({
      data: { studentId, note: NOTES[i % NOTES.length], author: coaches[i % coaches.length].name, createdAt: created },
    });
  }

  const enquiries = [
    { parentName: "Sunita Rao", phone: "9000000301", childName: "Advik Rao", childAge: 10, preferredBatch: "U-12 Foundation", status: "new" },
    { parentName: "Mohit Bansal", phone: "9000000302", childName: "Kiaan Bansal", childAge: 13, preferredBatch: "U-14 Development", status: "trial", trial: 3 },
    { parentName: "Farah Khan", phone: "9000000303", childName: "Ayaan Khan", childAge: 15, preferredBatch: "U-16 Elite", status: "trial", trial: 6 },
    { parentName: "Prakash Hegde", phone: "9000000304", childName: "Tanvi Hegde", childAge: 11, preferredBatch: "U-12 Foundation", status: "enrolled" },
    { parentName: "Lata Menon", phone: "9000000305", childName: "Rishi Menon", childAge: 17, preferredBatch: "High Performance", status: "new" },
    { parentName: "Arvind Das", phone: "9000000306", childName: "Soham Das", childAge: 12, preferredBatch: "U-14 Development", status: "lost" },
    { parentName: "Geeta Kamath", phone: "9000000307", childName: "Ira Kamath", childAge: 9, preferredBatch: "U-12 Foundation", status: "new" },
  ];
  for (const e of enquiries) {
    await prisma.enquiry.create({
      data: {
        parentName: e.parentName,
        phone: e.phone,
        childName: e.childName,
        childAge: e.childAge,
        preferredBatch: e.preferredBatch,
        status: e.status,
        notes: e.status === "lost" ? "Chose a school closer to home" : "Enquired after the open-nets weekend",
        trialDate: e.trial ? addDays(now, e.trial) : null,
      },
    });
  }

  const makeMatches = (squad: string[], opponents: string[], start: Date, played: number, total: number) =>
    Array.from({ length: total }, (_, i) => {
      const date = isoDay(addDays(start, i * 2));
      if (i >= played) {
        return { id: `m${i + 1}`, number: i + 1, date, time: "9:00 AM", opponent: opponents[i % opponents.length], venue: i % 2 ? "Main Ground" : "Away", completed: false };
      }
      const xi = squad.slice(0, 11);
      const stats = xi.map((studentId, k) => {
        const runs = Math.floor(r() * (k < 6 ? 60 : 18));
        return {
          studentId,
          runs,
          ballsFaced: Math.max(1, Math.round(runs * between(0.8, 1.4))),
          wickets: k >= 6 ? Math.floor(r() * 4) : 0,
          oversBowled: k >= 6 ? 4 : 0,
          catches: Math.floor(r() * 2),
          runOuts: r() < 0.1 ? 1 : 0,
          potm: false,
        };
      });
      stats.sort((a, b) => b.runs + b.wickets * 20 - (a.runs + a.wickets * 20))[0].potm = true;
      const teamRuns = stats.reduce((a, s) => a + s.runs, 0) + Math.floor(between(8, 20));
      const oppRuns = Math.round(teamRuns + between(-35, 20));
      return {
        id: `m${i + 1}`,
        number: i + 1,
        date,
        time: "9:00 AM",
        opponent: opponents[i % opponents.length],
        venue: i % 2 ? "Main Ground" : "Away",
        completed: true,
        teamRuns,
        teamWickets: Math.floor(between(3, 9)),
        oppRuns,
        result: teamRuns > oppRuns ? "won" : teamRuns < oppRuns ? "lost" : "tied",
        stats,
      };
    });

  const tournaments = [
    { name: "TwinOxis Winter Cup U-16", start: -40, end: -33, squad: studentsByBatch[1], status: "completed", played: 4, total: 4, venue: "TwinOxis Sports Complex" },
    { name: "District T20 League", start: -6, end: 20, squad: studentsByBatch[0], status: "ongoing", played: 2, total: 5, venue: "District Stadium" },
    { name: "U-14 Invitational", start: 25, end: 29, squad: studentsByBatch[2], status: "upcoming", played: 0, total: 3, venue: "Coastal Cricket Club" },
  ];
  for (const t of tournaments) {
    const startDate = addDays(now, t.start);
    const opponents = OPPONENTS.slice(tournaments.indexOf(t), tournaments.indexOf(t) + 4);
    await prisma.tournament.create({
      data: {
        name: t.name,
        startDate,
        endDate: addDays(now, t.end),
        format: "T20",
        venue: t.venue,
        status: t.status,
        opponents,
        studentIds: t.squad,
        matches: makeMatches(t.squad, opponents, startDate, t.played, t.total),
      },
    });
  }

  return { coaches: coaches.length, batches: BATCHES.length, students: allIds.length };
}

/**
 * Demo boot step. Seeds a full academy when the database has no students,
 * tops up attendance up to today, and resets the shared demo logins.
 */
export async function prepareDemoData() {
  const students = await prisma.student.count();
  if (students === 0) {
    console.log("Demo: empty database, seeding TwinOxis Sports Academy...");
    const counts = await seedRoster();
    console.log(`Demo: seeded ${counts.coaches} coaches, ${counts.batches} batches, ${counts.students} students.`);
  }
  await bootstrapPortalUsers();
  await prisma.user.updateMany({
    where: { role: "parent", pinChangedAt: null },
    data: { mustChangePin: false, pinChangedAt: new Date() },
  });
  await ensureDemoLogins();
  const added = await fillDemoAttendance();
  if (added) console.log(`Demo: added ${added} attendance marks up to today.`);
}
