import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import {
  ANONYMOUS_CATEGORIES,
  appendAnonymousFeedback,
  getServerDb,
  hashPassword,
  issueSessionToken,
  listAnonymousFeedback,
  sanitizeDbForInternalClient,
  sanitizeUserDto,
  saveServerDb,
  updateAnonymousFeedbackStatus,
  verifyPassword,
  verifySessionToken,
} from './db.ts';
import type { AnonymousCategory, AnonymousStatus } from './db.ts';
import { applyDemoData } from './demoData.ts';
import { recomputeCompanyLoyaltyAndOrders } from './loyalty.ts';
import { syncStorefrontOrderToCompany } from './orderSync.ts';
import { applyDbChanges, hasChanges } from '../src/utils/dbChanges.ts';
import type { DbChanges } from '../src/utils/dbChanges.ts';
import {
  computeAdminEmployeePerformance,
  computeAdminPurchaseInsights,
  computeAdminSalesAnalytics,
} from './analytics.ts';
import {
  buildWorkspaceZipBuffer,
  collectWorkspaceFiles,
  getGithubConfig,
  pushWorkspaceToGithub,
} from './github.ts';
import {
  buildDefaultLoyaltyConfig,
  buildInitialServerDb,
  getServerLoyaltyTierByCount,
  normalizeServerLoyaltyTier,
  SERVER_CUSTOMER_SOURCES,
  syncOverdueWorkNotifications,
} from './seed.ts';
import type {
  ServerB2bCompany,
  ServerCrmDatabase,
  ServerCustomerSource,
  ServerLoyaltyTier,
  ServerStoreOrder,
  ServerUserRecord,
} from './seed.ts';

interface AuthenticatedRequest extends Request {
  authUser?: ServerUserRecord;
}

const SESSION_COOKIE_NAME = 'ruangrupa_session';

function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function isSecureRequest(req: Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return req.secure || forwardedProto === 'https';
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const secureFlag = isSecureRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400${secureFlag}`
  );
}

function clearSessionCookie(req: Request, res: Response): void {
  const secureFlag = isSecureRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureFlag}`
  );
}

function getBearerToken(req: Request): string {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    const bearer = header.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  return cookies[SESSION_COOKIE_NAME] || '';
}

function hasAuthorizationBearer(req: Request): boolean {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') && header.slice(7).trim().length > 0;
}

function isSameOriginCookieMutation(req: Request): boolean {
  if (hasAuthorizationBearer(req)) return true;
  const origin = req.headers.origin;
  const referer = req.headers.referer;
  const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
  if (!expectedHost) return true;
  if (typeof origin === 'string' && origin) {
    try {
      return new URL(origin).host.toLowerCase() === expectedHost;
    } catch {
      return false;
    }
  }
  if (typeof referer === 'string' && referer) {
    try {
      return new URL(referer).host.toLowerCase() === expectedHost;
    } catch {
      return false;
    }
  }
  return true;
}

function authenticateMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !isSameOriginCookieMutation(req)) {
    res.status(403).json({ error: 'Permintaan lintas origin tidak diizinkan.' });
    return;
  }
  const token = getBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Autentikasi diperlukan. Silakan login terlebih dahulu.' });
    return;
  }
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Sesi tidak valid atau telah kedaluwarsa.' });
    return;
  }
  const db = getServerDb();
  const user = db.users.find((u) => u.id === payload.uid);
  if (!user || user.status !== 'Active') {
    res.status(401).json({ error: 'Akun tidak ditemukan atau sedang dinonaktifkan.' });
    return;
  }
  if ((user.tokenVersion || 1) !== payload.ver) {
    res.status(401).json({ error: 'Sesi dicabut setelah perubahan kredensial. Silakan login ulang.' });
    return;
  }
  req.authUser = user;
  next();
}

function requireRole(roles: Array<'customer' | 'staff' | 'admin'>) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    authenticateMiddleware(req, res, () => {
      if (!req.authUser || !roles.includes(req.authUser.role)) {
        res.status(403).json({
          error: 'Akses ditolak. Peran Anda tidak memiliki izin untuk mengakses resource ini.',
        });
        return;
      }
      next();
    });
  };
}

// Brute-force guard: failed logins per client IP + username, kept in memory.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;
const loginFailures = new Map<string, { count: number; resetAtMs: number }>();

function isLoginBlocked(key: string): boolean {
  const entry = loginFailures.get(key);
  return Boolean(entry && entry.resetAtMs > Date.now() && entry.count >= LOGIN_MAX_FAILURES);
}

function recordLoginFailure(key: string): void {
  const nowMs = Date.now();
  for (const [k, v] of loginFailures) {
    if (v.resetAtMs <= nowMs) loginFailures.delete(k);
  }
  const entry = loginFailures.get(key);
  if (entry) entry.count += 1;
  else loginFailures.set(key, { count: 1, resetAtMs: nowMs + LOGIN_WINDOW_MS });
}

function formatNowLabel(): string {
  return new Date().toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// Anyone can register, and names or e-mails on an order are typed freely: only the account that
// placed an order may see it
function isOwnOrder(order: ServerStoreOrder, user: ServerUserRecord): boolean {
  if (order.customerId) return order.customerId === user.id;
  return String(order.customerUsername || '').toLowerCase() === user.identifier.toLowerCase();
}

// Buyer app (packaged with Capacitor) and its local preview. Add website addresses with APP_ORIGINS.
const APP_ORIGINS = new Set([
  'http://localhost',
  'https://localhost',
  'capacitor://localhost',
  'http://localhost:5174',
  ...(process.env.APP_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean),
]);
const APP_PATHS = /^\/(api\/(shop|customer)\/|api\/auth\/(login|register|logout|me)$)/;

const REGISTER_WINDOW_MS = 60 * 60 * 1000;
const REGISTER_MAX_PER_WINDOW = 10;
const registrations = new Map<string, { count: number; resetAtMs: number }>();

function isRegistrationBlocked(ip: string): boolean {
  const nowMs = Date.now();
  for (const [key, entry] of registrations) {
    if (entry.resetAtMs <= nowMs) registrations.delete(key);
  }
  const entry = registrations.get(ip) || { count: 0, resetAtMs: nowMs + REGISTER_WINDOW_MS };
  entry.count += 1;
  registrations.set(ip, entry);
  return entry.count > REGISTER_MAX_PER_WINDOW;
}

export function createApiApp() {
  const app = express();
  const appliedChangeIds = new Set<string>();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((req, _res, next) => {
    const reqWithFlag = req as Request & { _body?: boolean };
    if (req.body !== undefined && typeof req.body === 'object' && req.body !== null) {
      reqWithFlag._body = true;
    }
    next();
  });

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (!origin || !APP_ORIGINS.has(origin) || !APP_PATHS.test(req.path)) {
      next();
      return;
    }
    // No Allow-Credentials: the app identifies itself with its token, never with cookies
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.vary('Origin');
    if (req.method !== 'OPTIONS') {
      next();
      return;
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
    res.status(204).end();
  });

  app.use(express.json({ limit: '6mb' }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // =========================================================================
  // 1. AUTHENTICATION & BOOTSTRAP ROUTES (CUSTOMER, INTERNAL STAFF & ADMIN)
  // =========================================================================
  app.get('/api/auth/status', (_req, res) => {
    const db = getServerDb();
    const admin = db.users.find((u) => u.role === 'admin');
    const employeesNeedPassword = db.users
      .filter((u) => u.role === 'staff' && !u.passwordHash)
      .map((u) => u.identifier);
    res.json({
      adminConfigured: Boolean(admin?.passwordHash),
      employeesNeedPassword,
    });
  });

  app.post('/api/auth/admin-setup', (req, res) => {
    const { adminPassword, initialEmployeePassword } = req.body || {};
    if (typeof adminPassword !== 'string' || adminPassword.trim().length < 6) {
      res.status(400).json({ error: 'Kata sandi Admin minimal 6 karakter.' });
      return;
    }

    const db = getServerDb();
    const admin = db.users.find((u) => u.role === 'admin');
    if (!admin) {
      res.status(500).json({ error: 'Akun Administrator tidak ditemukan.' });
      return;
    }
    if (admin.passwordHash) {
      res.status(409).json({ error: 'Kata sandi Admin sudah dikonfigurasi sebelumnya.' });
      return;
    }

    const adminHash = hashPassword(adminPassword.trim());
    admin.passwordSalt = adminHash.salt;
    admin.passwordHash = adminHash.hash;
    admin.updatedAt = new Date().toISOString().slice(0, 10);

    if (typeof initialEmployeePassword === 'string' && initialEmployeePassword.trim().length >= 6) {
      const empPlain = initialEmployeePassword.trim();
      for (const u of db.users) {
        if (u.role === 'staff' && !u.passwordHash) {
          const empHash = hashPassword(empPlain);
          u.passwordSalt = empHash.salt;
          u.passwordHash = empHash.hash;
          u.updatedAt = new Date().toISOString().slice(0, 10);
        }
      }
    }

    saveServerDb(db);
    const token = issueSessionToken(admin);
    setSessionCookie(req, res, token);
    res.json({ token, user: sanitizeUserDto(admin) });
  });

  app.post('/api/auth/claim-account', (req, res) => {
    const { identifier, password } = req.body || {};
    if (typeof identifier !== 'string' || !identifier.trim()) {
      res.status(400).json({ error: 'Masukkan username atau email akun.' });
      return;
    }
    if (typeof password !== 'string' || password.trim().length < 6) {
      res.status(400).json({ error: 'Kata sandi baru minimal 6 karakter.' });
      return;
    }

    const cleanId = identifier.trim().toLowerCase();
    const db = getServerDb();
    const target = db.users.find(
      (u) =>
        (u.identifier.toLowerCase() === cleanId || u.email.toLowerCase() === cleanId) &&
        u.role === 'staff'
    );

    if (!target) {
      res.status(404).json({ error: 'Akun internal tidak ditemukan.' });
      return;
    }
    if (target.status !== 'Active') {
      res.status(403).json({ error: 'Akun sedang dinonaktifkan oleh Admin.' });
      return;
    }
    if (target.passwordHash) {
      res.status(409).json({
        error: 'Akun ini sudah memiliki kata sandi. Silakan login atau minta Admin reset kata sandi.',
      });
      return;
    }

    const { salt, hash } = hashPassword(password.trim());
    target.passwordSalt = salt;
    target.passwordHash = hash;
    target.updatedAt = new Date().toISOString().slice(0, 10);
    saveServerDb(db);

    const token = issueSessionToken(target);
    setSessionCookie(req, res, token);
    res.json({ token, user: sanitizeUserDto(target) });
  });

  app.post('/api/auth/login', (req, res) => {
    const { identifier, password } = req.body || {};
    if (typeof identifier !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Username/email dan kata sandi wajib diisi.' });
      return;
    }
    const cleanId = identifier.trim().toLowerCase();
    const failureKey = `${req.ip}|${cleanId}`;
    if (isLoginBlocked(failureKey)) {
      res.status(429).json({ error: 'Terlalu banyak percobaan login. Coba lagi dalam 15 menit.' });
      return;
    }
    const db = getServerDb();
    const user = db.users.find(
      (u) =>
        u.identifier.toLowerCase() === cleanId ||
        u.email.toLowerCase() === cleanId ||
        (u.role === 'admin' && (cleanId === 'admin' || cleanId === '@admin'))
    );
    if (!user) {
      recordLoginFailure(failureKey);
      res.status(401).json({ error: 'Username / email atau kata sandi salah.' });
      return;
    }
    if (user.status !== 'Active') {
      res.status(403).json({ error: 'Akun Anda berstatus nonaktif. Hubungi Administrator.' });
      return;
    }
    if (!user.passwordHash) {
      res.status(409).json({
        code: user.role === 'admin' ? 'ADMIN_SETUP_REQUIRED' : 'PASSWORD_SETUP_REQUIRED',
        error:
          user.role === 'admin'
            ? 'Kata sandi Admin belum diatur. Lakukan pengaturan awal terlebih dahulu.'
            : 'Kata sandi akun ini belum diaktivasi. Buat kata sandi baru atau hubungi Admin.',
      });
      return;
    }

    const ok = verifyPassword(password, user.passwordSalt, user.passwordHash);
    if (!ok) {
      recordLoginFailure(failureKey);
      res.status(401).json({ error: 'Username / email atau kata sandi salah.' });
      return;
    }
    loginFailures.delete(failureKey);

    const token = issueSessionToken(user);
    setSessionCookie(req, res, token);
    res.json({ token, user: sanitizeUserDto(user) });
  });

  // Buyers create their own account; the role is fixed here and never read from the request
  app.post('/api/auth/register', (req, res) => {
    const { fullName, email, phone, password } = req.body || {};
    const name = typeof fullName === 'string' ? fullName.trim() : '';
    const mail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const phoneText = typeof phone === 'string' ? phone.trim() : '';
    if (name.length < 3 || name.length > 80) {
      res.status(400).json({ error: 'Nama wajib diisi (3 - 80 huruf).' });
      return;
    }
    if (mail.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
      res.status(400).json({ error: 'Alamat email belum benar.' });
      return;
    }
    if (!/^[0-9+\-\s]{8,20}$/.test(phoneText)) {
      res.status(400).json({ error: 'Nomor WhatsApp belum benar.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 100) {
      res.status(400).json({ error: 'Kata sandi minimal 8 karakter.' });
      return;
    }
    if (isRegistrationBlocked(String(req.ip))) {
      res.status(429).json({ error: 'Terlalu banyak pendaftaran. Coba lagi satu jam lagi.' });
      return;
    }
    const db = getServerDb();
    if (db.users.some((u) => u.email.toLowerCase() === mail || u.identifier.toLowerCase() === mail)) {
      res.status(409).json({ error: 'Email ini sudah terdaftar. Silakan masuk.' });
      return;
    }
    const { salt, hash } = hashPassword(password);
    const id = db.users.reduce((max, u) => Math.max(max, u.id), 0) + 1;
    const today = new Date().toISOString().slice(0, 10);
    const user: ServerUserRecord = {
      id,
      employeeCode: `CUST-${String(id).padStart(3, '0')}`,
      identifier: mail,
      fullName: name,
      email: mail,
      phone: phoneText,
      role: 'customer',
      department: 'Pelanggan',
      position: 'Pelanggan Terdaftar',
      monthlyTaskTarget: 0,
      status: 'Active',
      selfRegistered: true,
      passwordHash: hash,
      passwordSalt: salt,
      tokenVersion: 1,
      createdAt: today,
      updatedAt: today,
    };
    db.users.push(user);
    saveServerDb(db);
    const token = issueSessionToken(user);
    setSessionCookie(req, res, token);
    res.status(201).json({ token, user: sanitizeUserDto(user) });
  });

  // Public price list, so the app can show products before signing in
  app.get('/api/shop/catalog', (_req, res) => {
    const db = getServerDb();
    res.json({
      products: db.products.map((p) => ({
        id: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        flavor: p.flavor,
        description: p.description,
        price: p.price,
        stock: p.stock,
        image: p.image,
      })),
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const allDevices = Boolean(req.body?.allDevices);
    let revokedAllSessions = false;

    if (allDevices) {
      if (!isSameOriginCookieMutation(req)) {
        res.status(403).json({ error: 'Permintaan lintas origin tidak diizinkan.' });
        return;
      }
      const token = getBearerToken(req);
      const payload = token ? verifySessionToken(token) : null;
      if (payload) {
        const db = getServerDb();
        const user = db.users.find((u) => u.id === payload.uid);
        if (user && (user.tokenVersion || 1) === payload.ver) {
          user.tokenVersion = (user.tokenVersion || 1) + 1;
          user.updatedAt = new Date().toISOString().slice(0, 10);
          saveServerDb(db);
          revokedAllSessions = true;
        }
      }
    }

    clearSessionCookie(req, res);
    res.json({ ok: true, revokedAllSessions });
  });

  app.get('/api/auth/me', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
    const token = getBearerToken(req);
    res.json({ token, user: sanitizeUserDto(req.authUser!) });
  });

  // =========================================================================
  // 1B. CUSTOMER PORTAL ROUTES (ROLE: 'customer' | 'staff' | 'admin')
  // =========================================================================
  function normalizeOptionalInfoSource(raw?: unknown): ServerCustomerSource | undefined {
    if (typeof raw !== 'string') return undefined;
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const exact = SERVER_CUSTOMER_SOURCES.find((s) => s.toLowerCase() === trimmed.toLowerCase());
    if (exact) return exact;
    const low = trimmed.toLowerCase();
    if (low.includes('ig') || low.includes('instagram')) return 'Instagram';
    if (low.includes('tiktok')) return 'TikTok';
    if (low.includes('fb') || low.includes('facebook')) return 'Facebook';
    if (low.includes('google') || low.includes('web') || low.includes('seo')) return 'Google';
    if (low.includes('wa') || low.includes('whatsapp')) return 'WhatsApp';
    if (low.includes('market') || low.includes('tokped') || low.includes('shopee')) return 'Marketplace';
    if (low.includes('refer') || low.includes('rekomendasi') || low.includes('teman')) {
      return 'Rekomendasi Teman/Keluarga';
    }
    if (low.includes('toko') || low.includes('showroom') || low.includes('pameran')) {
      return 'Datang Langsung ke Toko';
    }
    return 'Lainnya';
  }

  function isCompletedPaidStatus(status?: string): boolean {
    return Boolean(status) && status !== 'Dibatalkan' && status !== 'Menunggu Pembayaran';
  }

  function resolveTierFromConfig(
    db: ServerCrmDatabase,
    completedCount: number
  ): {
    tier: ServerLoyaltyTier;
    discountPercent: number;
    nextTier: ServerLoyaltyTier | null;
    nextTierMinPurchases: number | null;
    purchasesNeededForNextTier: number;
    tierRules: ReturnType<typeof buildDefaultLoyaltyConfig>['tierRules'];
  } {
    const cfgRules = db.loyaltyConfig?.tierRules?.length
      ? db.loyaltyConfig.tierRules
      : buildDefaultLoyaltyConfig().tierRules;
    const asc = [...cfgRules].sort((a, b) => a.minPurchases - b.minPurchases);
    const count = Math.max(0, Math.floor(completedCount || 0));
    let achieved = asc[0];
    for (const r of asc) {
      if (count >= r.minPurchases) achieved = r;
    }
    const fallback = getServerLoyaltyTierByCount(count);
    const nextRule = asc.find((r) => r.minPurchases > count) || null;
    return {
      tier: achieved?.tier || fallback.tier,
      discountPercent:
        typeof achieved?.discountPercent === 'number'
          ? achieved.discountPercent
          : fallback.discountPercent,
      nextTier: nextRule ? nextRule.tier : null,
      nextTierMinPurchases: nextRule ? nextRule.minPurchases : null,
      purchasesNeededForNextTier: nextRule ? Math.max(0, nextRule.minPurchases - count) : 0,
      tierRules: asc,
    };
  }

  /**
   * The company an admin approved for this account, or null. Both ID and name must still match,
   * so a reused company ID or a renamed company never carries the approval over.
   */
  function getApprovedCompany(
    db: ServerCrmDatabase,
    user: ServerUserRecord
  ): ServerB2bCompany | null {
    const approved = user.approvedCompany;
    if (!approved) return null;
    return (
      db.b2bCompanies.find(
        (c) =>
          c.id === approved.id &&
          !c.isArchived &&
          c.isCustomer &&
          c.ptName.trim().toLowerCase() === approved.ptName.trim().toLowerCase()
      ) || null
    );
  }

  function computeAccountLoyaltySummary(
    db: ServerCrmDatabase,
    authUser: ServerUserRecord,
    preferredPtName?: string
  ) {
    const cleanPreferred = (preferredPtName || '').trim().toLowerCase();

    const myOrders = (Array.isArray(db.orders) ? db.orders : [])
      .filter(
        (o) => isOwnOrder(o, authUser)
      )
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

    const lastOrderPt = myOrders.find((o) => Boolean(o.companyName?.trim()))?.companyName?.trim() || '';
    const lastOrderSource =
      myOrders.find((o) => o.infoSource && o.infoSource !== 'Belum Diketahui')?.infoSource || '';

    const lookupPt = (cleanPreferred || lastOrderPt).toLowerCase();
    const activeB2bCompanies = (Array.isArray(db.b2bCompanies) ? db.b2bCompanies : []).filter(
      (c) => !c.isArchived && c.isCustomer
    );

    // A typed PT name proves nothing: company tier and totals need admin approval
    const approvedCompany = getApprovedCompany(db, authUser);
    const matchedCompany =
      approvedCompany && (!lookupPt || approvedCompany.ptName.trim().toLowerCase() === lookupPt)
        ? approvedCompany
        : null;

    // Count completed paid & pending orders for the linked company (or fallback to this user's own storefront orders)
    let completedPurchaseCount = 0;
    let pendingPurchaseCount = 0;
    let totalSpendIdr = 0;

    if (matchedCompany) {
      const compOrders = Array.isArray(matchedCompany.orders) ? matchedCompany.orders : [];
      const paidOrders = compOrders.filter((o) => isCompletedPaidStatus(o.paymentStatus));
      completedPurchaseCount = paidOrders.length;
      pendingPurchaseCount = compOrders.filter((o) => o.paymentStatus === 'Menunggu Pembayaran').length;
      totalSpendIdr = paidOrders.reduce((s, o) => s + (o.netAmountIdr || 0), 0);
    } else {
      const paidMine = myOrders.filter((o) => isCompletedPaidStatus(o.paymentStatus));
      completedPurchaseCount = paidMine.length;
      pendingPurchaseCount = myOrders.filter((o) => o.paymentStatus === 'Menunggu Pembayaran').length;
      totalSpendIdr = paidMine.reduce(
        (s, o) => s + Math.max(0, (o.totalAmount || 0) - (o.shippingFee || 0)),
        0
      );
    }

    const tierInfo = resolveTierFromConfig(db, completedPurchaseCount);

    // Compute ranking among all official B2B customer accounts
    const leaderboard = activeB2bCompanies.map((c) => {
      const paid = (Array.isArray(c.orders) ? c.orders : []).filter((o) =>
        isCompletedPaidStatus(o.paymentStatus)
      );
      return {
        companyId: c.id,
        count: paid.length,
        spend: paid.reduce((s, o) => s + (o.netAmountIdr || 0), 0),
      };
    });
    if (!matchedCompany) {
      leaderboard.push({ companyId: -1, count: completedPurchaseCount, spend: totalSpendIdr });
    }
    leaderboard.sort((a, b) => b.count - a.count || b.spend - a.spend || a.companyId - b.companyId);

    const targetId = matchedCompany ? matchedCompany.id : -1;
    const rankIdx = leaderboard.findIndex((item) => item.companyId === targetId);
    const rankPosition = rankIdx >= 0 ? rankIdx + 1 : leaderboard.length;

    return {
      tier: tierInfo.tier,
      discountPercent: tierInfo.discountPercent,
      completedPurchaseCount,
      pendingPurchaseCount,
      totalSpendIdr,
      nextTier: tierInfo.nextTier,
      nextTierMinPurchases: tierInfo.nextTierMinPurchases,
      purchasesNeededForNextTier: tierInfo.purchasesNeededForNextTier,
      rankPosition,
      totalRankedAccounts: leaderboard.length,
      linkedCompanyId: matchedCompany ? matchedCompany.id : null,
      linkedPtName: matchedCompany ? matchedCompany.ptName : lastOrderPt,
      pendingPtName: authUser.companyRequest?.ptName || '',
      defaultSource:
        (matchedCompany?.customerSource && matchedCompany.customerSource !== 'Belum Diketahui'
          ? matchedCompany.customerSource
          : lastOrderSource) || '',
      tierRules: tierInfo.tierRules,
    };
  }

  app.get(
    '/api/customer/portal',
    requireRole(['customer', 'staff', 'admin']),
    (req: AuthenticatedRequest, res) => {
      const db = getServerDb();
      const actorId = req.authUser!.identifier.toLowerCase();
      const ptQuery = typeof req.query.ptName === 'string' ? req.query.ptName : undefined;

      const activePromos = (Array.isArray(db.websitePromos) ? db.websitePromos : []).filter(
        (p) => Boolean(p.isActive)
      );

      const mySurveys = (Array.isArray(db.customerSurveys) ? db.customerSurveys : []).filter(
        (s) =>
          String(s.createdBy || '').toLowerCase() === actorId
      );

      const myComplaints = (Array.isArray(db.customerComplaints) ? db.customerComplaints : []).filter(
        (c) =>
          String(c.createdBy || '').toLowerCase() === actorId
      );

      const myWishlistProductIds = Array.from(
        new Set(
          (Array.isArray(db.websiteEngagementEvents) ? db.websiteEngagementEvents : [])
            .filter(
              (ev) =>
                ev.eventType === 'wishlist_add' &&
                Number(ev.productId) > 0 &&
                String(ev.ptName || '').toLowerCase() === actorId
            )
            .map((ev) => Number(ev.productId))
        )
      );

      const myOrders = (Array.isArray(db.orders) ? db.orders : [])
        .filter(
          (o) =>
            isOwnOrder(o, req.authUser!) ||
            (req.authUser!.role === 'admin' || req.authUser!.role === 'staff')
        )
        .slice()
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

      const accountLoyalty = computeAccountLoyaltySummary(db, req.authUser!, ptQuery);

      res.json({
        settings: db.settings,
        products: db.products,
        promos: activePromos,
        mySurveys,
        myComplaints,
        myWishlistProductIds,
        myOrders,
        accountLoyalty,
      });
    }
  );

  app.post(
    '/api/customer/orders',
    requireRole(['customer', 'staff', 'admin']),
    (req: AuthenticatedRequest, res) => {
      const {
        items,
        companyName,
        infoSource,
        customerName,
        customerEmail,
        customerPhone,
        address,
        city,
        notes,
        paymentMethod,
        promoCode,
        channel,
        clientOrderId,
      } = req.body || {};

      // The app repeats an order when the reply got lost; answer with the one already made
      const requestId =
        typeof clientOrderId === 'string' && clientOrderId.length <= 80 ? clientOrderId : '';
      const existing = requestId
        ? (getServerDb().orders || []).find(
            (o) => o.clientOrderId === requestId && o.customerId === req.authUser!.id
          )
        : undefined;
      if (existing) {
        const current = getServerDb();
        res.json({
          ok: true,
          order: existing,
          products: current.products,
          accountLoyalty: computeAccountLoyaltySummary(current, req.authUser!, existing.companyName),
        });
        return;
      }

      if (!Array.isArray(items) || items.length === 0) {
        res.status(400).json({ error: 'Keranjang belanja masih kosong.' });
        return;
      }
      if (typeof companyName !== 'string' || companyName.trim().length < 3) {
        res.status(400).json({
          error: 'Nama PT / Perusahaan wajib diisi (minimal 3 karakter) sebelum melakukan pembelian.',
        });
        return;
      }
      if (typeof customerName !== 'string' || !customerName.trim()) {
        res.status(400).json({ error: 'Nama penerima wajib diisi.' });
        return;
      }
      if (typeof customerPhone !== 'string' || !customerPhone.trim()) {
        res.status(400).json({ error: 'Nomor WhatsApp / telepon penerima wajib diisi.' });
        return;
      }
      if (typeof address !== 'string' || address.trim().length < 5) {
        res.status(400).json({ error: 'Alamat pengiriman lengkap wajib diisi.' });
        return;
      }

      const db = getServerDb();
      const validatedLines: Array<{
        product: (typeof db.products)[number];
        qty: number;
      }> = [];

      for (const rawItem of items) {
        const pid = Number(rawItem?.productId);
        const qty = Math.max(1, Math.floor(Number(rawItem?.qty) || 0));
        const prod = db.products.find((p) => p.id === pid);
        if (!prod) {
          res.status(404).json({ error: `Produk ID ${pid} tidak ditemukan di katalog.` });
          return;
        }
        if (prod.stock < qty) {
          res.status(409).json({
            error: `Stok ${prod.name} tidak mencukupi (tersedia ${prod.stock}, diminta ${qty}).`,
          });
          return;
        }
        validatedLines.push({ product: prod, qty });
      }

      const cleanCompanyName = companyName.trim();
      const parsedSource = normalizeOptionalInfoSource(infoSource);
      const loyaltyBefore = computeAccountLoyaltySummary(db, req.authUser!, cleanCompanyName);
      const tierDiscountPct = Math.max(0, Math.min(80, loyaltyBefore.discountPercent || 0));

      const cleanPromo = typeof promoCode === 'string' ? promoCode.trim().toUpperCase() : '';
      const activeWebsitePromo = cleanPromo
        ? (Array.isArray(db.websitePromos) ? db.websitePromos : []).find(
            (p) => Boolean(p.isActive) && String(p.code || '').toUpperCase() === cleanPromo
          )
        : undefined;
      const promoCodePct = activeWebsitePromo
        ? Math.min(80, Math.max(0, Number(activeWebsitePromo.discountPercent) || 0))
        : 0;

      // Account-tier-based discount (Reguler 0%, Copper 3%, Silver 7%, Gold 15%), anti-double-discount against promo code
      const effectivePct = Math.max(tierDiscountPct, promoCodePct);
      const usedPromoCode = Boolean(activeWebsitePromo && promoCodePct > tierDiscountPct);

      let grossBeforeDiscount = 0;
      let finalItemsSubtotal = 0;

      const orderItems = validatedLines.map(({ product, qty }) => {
        const finalUnit =
          effectivePct > 0 ? Math.round(product.price * (1 - effectivePct / 100)) : product.price;

        grossBeforeDiscount += product.price * qty;
        finalItemsSubtotal += finalUnit * qty;

        return {
          productId: product.id,
          name: product.name,
          qty,
          unitPrice: finalUnit,
          image: product.image,
        };
      });

      const totalDiscountSaved = Math.max(0, grossBeforeDiscount - finalItemsSubtotal);

      const cityTrimmed = typeof city === 'string' && city.trim() ? city.trim() : 'Jakarta';
      const methodTrimmed =
        typeof paymentMethod === 'string' && paymentMethod.trim()
          ? paymentMethod.trim()
          : 'Transfer Bank BCA / Mandiri';
      const isPickupOrFreeShip =
        finalItemsSubtotal >= 3000000 ||
        cityTrimmed.toLowerCase().includes('ambil') ||
        methodTrimmed.toLowerCase().includes('showroom');
      const shippingFee = isPickupOrFreeShip ? 0 : 75000;
      const totalAmount = finalItemsSubtotal + shippingFee;

      const nowMs = Date.now();
      const orderSeq = (Array.isArray(db.orders) ? db.orders.length : 0) + 1;
      const orderNumber = `ORD-RRL-${new Date(nowMs).getFullYear()}-${String(orderSeq).padStart(4, '0')}`;

      for (const { product, qty } of validatedLines) {
        product.stock = Math.max(0, product.stock - qty);
        product.totalSold = (product.totalSold || 0) + qty;
      }

      if (usedPromoCode && activeWebsitePromo) {
        activeWebsitePromo.redemptionsCount = Number(activeWebsitePromo.redemptionsCount || 0) + 1;
      }

      const newOrder: ServerStoreOrder = {
        orderNumber,
        customerId: req.authUser!.id,
        customerUsername: req.authUser!.identifier,
        customerName: customerName.trim(),
        companyName: cleanCompanyName,
        clientOrderId: requestId || undefined,
        channel: channel === 'kantor3d' ? 'Aplikasi Kantor 3D' : undefined,
        infoSource: parsedSource,
        customerEmail:
          typeof customerEmail === 'string' && customerEmail.trim()
            ? customerEmail.trim()
            : req.authUser!.email,
        customerPhone: customerPhone.trim(),
        address: address.trim(),
        city: cityTrimmed,
        notes: typeof notes === 'string' ? notes.trim() : '',
        paymentMethod: methodTrimmed,
        paymentStatus: 'Menunggu Pembayaran',
        orderStatus: 'Menunggu Konfirmasi Pembayaran',
        grossSubtotalAmount: grossBeforeDiscount,
        subtotalAmount: grossBeforeDiscount,
        loyaltyTierAtOrder: loyaltyBefore.tier,
        loyaltyDiscountPercent: effectivePct,
        discountCode: usedPromoCode ? cleanPromo : undefined,
        discountAmount: totalDiscountSaved,
        shippingFee,
        totalAmount,
        items: orderItems,
        createdAt: formatNowLabel(),
        createdAtMs: nowMs,
      };

      // No payment gateway is connected, so every order starts unpaid until an admin confirms it.
      // Sync automatically into B2B Companies & KPI tables/summaries
      syncStorefrontOrderToCompany(db, newOrder, req.authUser!);

      const buyer = req.authUser!;
      if (
        buyer.role === 'customer' &&
        newOrder.linkedCompanyId &&
        getApprovedCompany(db, buyer)?.id !== newOrder.linkedCompanyId
      ) {
        buyer.companyRequest = {
          id: newOrder.linkedCompanyId,
          ptName: cleanCompanyName,
          requestedAtMs: nowMs,
        };
      }

      db.orders = [newOrder, ...(Array.isArray(db.orders) ? db.orders : [])];
      saveServerDb(db);

      const accountLoyaltyAfter = computeAccountLoyaltySummary(db, req.authUser!, cleanCompanyName);

      res.status(201).json({
        ok: true,
        order: newOrder,
        products: db.products,
        accountLoyalty: accountLoyaltyAfter,
      });
    }
  );

  app.patch(
    '/api/customer/orders/:orderNumber/pay',
    requireRole(['admin']),
    (req: AuthenticatedRequest, res) => {
      const targetNo = String(req.params.orderNumber || '').trim();
      const db = getServerDb();
      const order = (Array.isArray(db.orders) ? db.orders : []).find(
        (o) => o.orderNumber === targetNo
      );
      if (!order) {
        res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
        return;
      }
      if (order.paymentStatus !== 'Menunggu Pembayaran') {
        res.status(409).json({ error: `Pesanan ini sudah berstatus ${order.paymentStatus}.` });
        return;
      }
      const customer = db.users.find((u) => u.id === order.customerId) || req.authUser!;
      order.paymentStatus = 'Lunas';
      order.orderStatus = 'Diproses & Siap Kirim';
      // Update corresponding B2B/KPI purchase record to Lunas and recompute loyalty tier
      syncStorefrontOrderToCompany(db, order, customer);
      saveServerDb(db);
      res.json({ ok: true, order, db: sanitizeDbForInternalClient(getServerDb()) });
    }
  );

  app.post(
    '/api/customer/events',
    requireRole(['customer', 'staff', 'admin']),
    (req: AuthenticatedRequest, res) => {
      const { eventType, promoId, productId, utm_source, utm_medium, utm_campaign } =
        req.body || {};
      const validEvents = ['promo_view', 'promo_click', 'product_view', 'wishlist_add', 'cart_add'];
      if (!validEvents.includes(eventType)) {
        res.status(400).json({ error: 'Jenis aktivitas tidak valid.' });
        return;
      }
      const db = getServerDb();
      const promos = Array.isArray(db.websitePromos) ? db.websitePromos : [];
      const events = Array.isArray(db.websiteEngagementEvents) ? db.websiteEngagementEvents : [];
      const promo = promoId ? promos.find((p) => Number(p.id) === Number(promoId)) : undefined;
      const product = productId ? db.products.find((p) => p.id === Number(productId)) : undefined;

      if (promo) {
        if (eventType === 'promo_view') promo.viewsCount = Number(promo.viewsCount || 0) + 1;
        if (eventType === 'promo_click') promo.clicksCount = Number(promo.clicksCount || 0) + 1;
      }

      const nextId = events.reduce((m, e) => Math.max(m, Number(e.id) || 0), 0) + 1;
      const nowMs = Date.now();
      const record = {
        id: nextId,
        eventType,
        promoId: promo ? Number(promo.id) : undefined,
        promoCode: promo ? String(promo.code) : undefined,
        productId: product ? product.id : undefined,
        productName: product ? product.name : undefined,
        companyId: undefined,
        ptName: req.authUser?.identifier || 'pelanggan',
        utm_source: typeof utm_source === 'string' ? utm_source.trim() : undefined,
        utm_medium: typeof utm_medium === 'string' ? utm_medium.trim() : undefined,
        utm_campaign: typeof utm_campaign === 'string' ? utm_campaign.trim() : undefined,
        createdAt: formatNowLabel(),
        createdAtMs: nowMs,
      };
      db.websiteEngagementEvents = [record, ...events];
      saveServerDb(db);
      res.status(201).json({ ok: true, event: record });
    }
  );

  app.post(
    '/api/customer/surveys',
    requireRole(['customer', 'staff', 'admin']),
    (req: AuthenticatedRequest, res) => {
      const { csatScore, npsScore, cesScore, comment } = req.body || {};
      const csat = Number(csatScore);
      const nps = Number(npsScore);
      const ces = Number(cesScore);
      if (
        !Number.isFinite(csat) ||
        csat < 1 ||
        csat > 5 ||
        !Number.isFinite(nps) ||
        nps < 0 ||
        nps > 10 ||
        !Number.isFinite(ces) ||
        ces < 1 ||
        ces > 5
      ) {
        res.status(400).json({
          error: 'Skor survei di luar rentang valid (CSAT 1-5, NPS 0-10, CES 1-5).',
        });
        return;
      }
      const db = getServerDb();
      const list = Array.isArray(db.customerSurveys) ? db.customerSurveys : [];
      const nextId = list.reduce((m, s) => Math.max(m, Number(s.id) || 0), 0) + 1;
      const isoDate = new Date().toISOString().slice(0, 10);
      const parsedMs = Date.parse(`${isoDate}T12:00:00+07:00`);
      const record = {
        id: nextId,
        companyId: getApprovedCompany(db, req.authUser!)?.id || 0,
        ptName: req.authUser?.fullName || 'Pelanggan Ruangrupa Living',
        csatScore: csat,
        npsScore: nps,
        cesScore: ces,
        comment: typeof comment === 'string' ? comment.trim() : '',
        surveyDate: isoDate,
        surveyDateMs: Number.isFinite(parsedMs) ? parsedMs : Date.now(),
        createdBy: req.authUser?.identifier || 'pelanggan',
      };
      db.customerSurveys = [record, ...list];
      saveServerDb(db);
      res.status(201).json({ ok: true, record });
    }
  );

  app.post(
    '/api/customer/complaints',
    requireRole(['customer', 'staff', 'admin']),
    (req: AuthenticatedRequest, res) => {
      const { category, description } = req.body || {};
      if (typeof description !== 'string' || description.trim().length < 5) {
        res.status(400).json({ error: 'Deskripsi keluhan atau pertanyaan minimal 5 karakter.' });
        return;
      }
      const db = getServerDb();
      const list = Array.isArray(db.customerComplaints) ? db.customerComplaints : [];
      const nextId = list.reduce((m, c) => Math.max(m, Number(c.id) || 0), 0) + 1;
      const nowMs = Date.now();
      const record = {
        id: nextId,
        ticketCode: `CMP-TKT-${String(nextId).padStart(4, '0')}`,
        companyId: getApprovedCompany(db, req.authUser!)?.id || 0,
        ptName: req.authUser?.fullName || 'Pelanggan Ruangrupa Living',
        category:
          typeof category === 'string' && category.trim() ? category.trim() : 'Layanan & Produk',
        description: description.trim(),
        status: 'Terbuka',
        openedAt: formatNowLabel(),
        openedAtMs: nowMs,
        resolvedAt: undefined,
        resolvedAtMs: null,
        assignedTo: 'A',
        createdBy: req.authUser?.identifier || 'pelanggan',
      };
      db.customerComplaints = [record, ...list];
      saveServerDb(db);
      res.status(201).json({ ok: true, record });
    }
  );

  // =========================================================================
  // 2. CRM & WORKSPACE ROUTES (ROLE: 'staff' | 'admin')
  // =========================================================================
  app.get('/api/internal/crm', requireRole(['staff', 'admin']), (_req, res) => {
    const db = getServerDb();
    const synced = syncOverdueWorkNotifications(
      db.workSchedules || [],
      db.workNotifications || [],
      Date.now()
    );
    if (JSON.stringify(synced) !== JSON.stringify(db.workNotifications || [])) {
      db.workNotifications = synced;
      saveServerDb(db);
    }
    res.json({ db: sanitizeDbForInternalClient(db) });
  });

  app.put('/api/internal/crm', requireRole(['staff', 'admin']), (req: AuthenticatedRequest, res) => {
    const changes = req.body?.changes as DbChanges | undefined;
    const changeId = String(req.body?.changeId || '');
    if (!changes || typeof changes !== 'object' || typeof changes.lists !== 'object' || !changeId) {
      res.status(400).json({ error: 'Versi halaman sudah lama. Muat ulang halaman lalu coba lagi.' });
      return;
    }
    const db = getServerDb();
    // The browser repeats a save when the reply got lost; apply it only once
    if (appliedChangeIds.has(changeId)) {
      res.json({ db: sanitizeDbForInternalClient(db) });
      return;
    }
    if (!changes.settings || !hasChanges(changes)) {
      res.json({ db: sanitizeDbForInternalClient(db) });
      return;
    }
    const incoming = applyDbChanges(
      {
        products: db.products,
        b2bCompanies: db.b2bCompanies,
        workSchedules: db.workSchedules,
        settings: db.settings,
        b2bDraft: db.b2bDraft,
      },
      changes
    );
    const isAdminActor = req.authUser?.role === 'admin';
    const existingById = new Map(db.b2bCompanies.map((c) => [c.id, c]));
    // Storefront payment status only changes through the admin confirmation route
    const storefrontStatus = new Map(
      (Array.isArray(db.orders) ? db.orders : []).map((o) => [o.orderNumber, o.paymentStatus])
    );

    // Never allow CRM sync to mutate users/roles/passwords
    db.products = incoming.products;
    if (changes.lists.b2bCompanies) {
      db.b2bCompanies = incoming.b2bCompanies.map((typedComp) => {
        const isCust = Boolean(typedComp.isCustomer);
        const prev = existingById.get(typedComp.id);
        return recomputeCompanyLoyaltyAndOrders({
          ...typedComp,
          approvedGoldDiscount15: isAdminActor
            ? typedComp.approvedGoldDiscount15
            : prev?.approvedGoldDiscount15,
          approvedGoldDiscountBy: isAdminActor
            ? typedComp.approvedGoldDiscountBy
            : prev?.approvedGoldDiscountBy,
          approvedGoldDiscountAt: isAdminActor
            ? typedComp.approvedGoldDiscountAt
            : prev?.approvedGoldDiscountAt,
          // Strict rule: prospects cannot store contract orders or B2B discounts until approved as official client
          orders:
            isCust && Array.isArray(typedComp.orders)
              ? (typedComp.orders ?? []).map((o) => ({
                  ...o,
                  paymentStatus: storefrontStatus.get(o.orderNumber) ?? o.paymentStatus,
                }))
              : [],
        }, db.loyaltyConfig);
      });
    }
    db.workSchedules = incoming.workSchedules;
    db.settings = incoming.settings;
    db.b2bDraft = incoming.b2bDraft;

    db.workNotifications = syncOverdueWorkNotifications(
      db.workSchedules || [],
      db.workNotifications || [],
      Date.now()
    );

    saveServerDb(db);
    appliedChangeIds.add(changeId);
    if (appliedChangeIds.size > 500) {
      appliedChangeIds.delete(appliedChangeIds.values().next().value as string);
    }
    res.json({ db: sanitizeDbForInternalClient(db) });
  });

  app.post('/api/internal/reset', requireRole(['admin']), (_req, res) => {
    const currentDb = getServerDb();
    const freshOperational = buildInitialServerDb(Date.now());
    // Companies are rebuilt, so approvals for the old ones no longer apply
    freshOperational.users = currentDb.users.map((u) => ({
      ...u,
      approvedCompany: undefined,
      companyRequest: undefined,
    }));
    applyDemoData(freshOperational, Date.now());
    const saved = saveServerDb(freshOperational);
    res.json({ db: sanitizeDbForInternalClient(saved) });
  });

  // =========================================================================
  // 2B. CRM KPI & ENGAGEMENT ROUTES (STAFF & ADMIN WITH RBAC)
  // =========================================================================
  app.patch('/api/crm/companies/:id/source', requireRole(['admin']), (req: AuthenticatedRequest, res) => {
    const companyId = Number(req.params.id);
    const { customerSource, firstTouchAttribution, lastTouchAttribution, campaignName, reason } =
      req.body || {};
    if (typeof customerSource !== 'string' || !customerSource.trim()) {
      res.status(400).json({ error: 'Sumber customer wajib dipilih.' });
      return;
    }
    const db = getServerDb();
    const company = db.b2bCompanies.find((c) => c.id === companyId);
    if (!company) {
      res.status(404).json({ error: 'Data perusahaan/pelanggan tidak ditemukan.' });
      return;
    }
    const prevSource = company.customerSource || 'Belum Diketahui';
    const nextSource = customerSource.trim() as typeof company.customerSource;
    const nowMs = Date.now();
    const history = Array.isArray(company.sourceHistory) ? [...company.sourceHistory] : [];
    const nextHistId = history.reduce((m, h) => Math.max(m, h.id), 0) + 1;
    history.unshift({
      id: nextHistId,
      previousSource: prevSource,
      nextSource: String(nextSource),
      reason: typeof reason === 'string' && reason.trim() ? reason.trim() : 'Koreksi sumber oleh Admin',
      editedBy: req.authUser?.identifier || '@admin',
      editedAt: formatNowLabel(),
      editedAtMs: nowMs,
    });
    company.customerSource = nextSource;
    if (typeof firstTouchAttribution === 'string' && firstTouchAttribution.trim()) {
      company.firstTouchAttribution = firstTouchAttribution.trim();
    }
    if (typeof lastTouchAttribution === 'string' && lastTouchAttribution.trim()) {
      company.lastTouchAttribution = lastTouchAttribution.trim();
    }
    if (typeof campaignName === 'string') {
      company.campaignName = campaignName.trim();
    }
    company.sourceHistory = history;
    saveServerDb(db);
    res.json({ ok: true, company, db: sanitizeDbForInternalClient(db) });
  });

  app.post('/api/crm/marketing-costs', requireRole(['admin']), (req: AuthenticatedRequest, res) => {
    const { channel, campaignName, periodDate, amountIdr, notes } = req.body || {};
    const numAmount = Number(amountIdr);
    if (typeof channel !== 'string' || !channel.trim()) {
      res.status(400).json({ error: 'Kanal akuisisi wajib dipilih.' });
      return;
    }
    if (!Number.isFinite(numAmount) || numAmount < 0) {
      res.status(400).json({ error: 'Nominal biaya akuisisi tidak valid.' });
      return;
    }
    const db = getServerDb();
    const list = Array.isArray(db.marketingCosts) ? db.marketingCosts : [];
    const nextId = list.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
    const isoDate =
      typeof periodDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(periodDate)
        ? periodDate
        : new Date().toISOString().slice(0, 10);
    const parsedMs = Date.parse(`${isoDate}T12:00:00+07:00`);
    const record = {
      id: nextId,
      channel: channel.trim(),
      campaignName: typeof campaignName === 'string' ? campaignName.trim() : '',
      periodDate: isoDate,
      periodDateMs: Number.isFinite(parsedMs) ? parsedMs : Date.now(),
      amountIdr: Math.round(numAmount),
      notes: typeof notes === 'string' ? notes.trim() : '',
      createdBy: req.authUser?.identifier || '@admin',
      createdAt: formatNowLabel(),
    };
    db.marketingCosts = [record, ...list];
    saveServerDb(db);
    res.status(201).json({ ok: true, record, db: sanitizeDbForInternalClient(db) });
  });

  app.delete('/api/crm/marketing-costs/:id', requireRole(['admin']), (req, res) => {
    const id = Number(req.params.id);
    const db = getServerDb();
    db.marketingCosts = (db.marketingCosts || []).filter((r) => Number(r.id) !== id);
    saveServerDb(db);
    res.json({ ok: true, db: sanitizeDbForInternalClient(db) });
  });

  app.put('/api/crm/loyalty-config', requireRole(['admin']), (req: AuthenticatedRequest, res) => {
    const incoming = req.body?.loyaltyConfig;
    if (!incoming || typeof incoming !== 'object' || !Array.isArray(incoming.tierRules)) {
      res.status(400).json({ error: 'Konfigurasi aturan tingkatan loyalitas tidak valid.' });
      return;
    }
    const db = getServerDb();
    const defaults = buildDefaultLoyaltyConfig();
    const allowedTiers: ServerLoyaltyTier[] = ['Reguler', 'Copper', 'Silver', 'Gold'];
    const normalizedRules = allowedTiers.map((tierName) => {
      const defRule = defaults.tierRules.find((d) => d.tier === tierName)!;
      const match = incoming.tierRules.find(
        (r: { tier?: string }) => normalizeServerLoyaltyTier(r?.tier) === tierName
      );
      if (!match) return defRule;
      return {
        tier: tierName,
        minPurchases:
          Number.isFinite(Number(match.minPurchases)) && Number(match.minPurchases) >= 0
            ? Math.floor(Number(match.minPurchases))
            : defRule.minPurchases,
        maxPurchases:
          match.maxPurchases === null
            ? null
            : Number.isFinite(Number(match.maxPurchases))
            ? Math.floor(Number(match.maxPurchases))
            : defRule.maxPurchases,
        discountPercent:
          Number.isFinite(Number(match.discountPercent))
            ? Math.min(50, Math.max(0, Number(match.discountPercent)))
            : defRule.discountPercent,
        benefitSummary:
          typeof match.benefitSummary === 'string' && match.benefitSummary.trim()
            ? match.benefitSummary.trim()
            : defRule.benefitSummary,
      };
    });

    db.loyaltyConfig = {
      tierRules: normalizedRules,
      updatedAt: formatNowLabel(),
      updatedBy: req.authUser?.identifier || '@admin',
    };
    saveServerDb(db);
    res.json({ ok: true, loyaltyConfig: db.loyaltyConfig, db: sanitizeDbForInternalClient(db) });
  });

  app.post(
    '/api/crm/companies/:id/approve-gold-discount',
    requireRole(['admin']),
    (req: AuthenticatedRequest, res) => {
      const companyId = Number(req.params.id);
      const approve = Boolean(req.body?.approve);
      const db = getServerDb();
      const company = db.b2bCompanies.find((c) => c.id === companyId);
      if (!company) {
        res.status(404).json({ error: 'Pelanggan tidak ditemukan.' });
        return;
      }
      const recomputed = recomputeCompanyLoyaltyAndOrders(company, db.loyaltyConfig);
      company.loyaltyTier = recomputed.loyaltyTier;
      company.loyaltyDiscountPercent = recomputed.loyaltyDiscountPercent;
      company.completedPurchaseCount = recomputed.completedPurchaseCount;
      company.approvedGoldDiscount15 = approve;
      company.approvedGoldDiscountBy = approve ? req.authUser?.identifier || '@admin' : undefined;
      company.approvedGoldDiscountAt = approve ? formatNowLabel() : undefined;
      saveServerDb(db);
      res.json({ ok: true, company, db: sanitizeDbForInternalClient(db) });
    }
  );

  app.post('/api/crm/coupons', requireRole(['admin']), (req: AuthenticatedRequest, res) => {
    const { code, title, kind, targetTier, companyId, discountPercent } = req.body || {};
    if (typeof code !== 'string' || !code.trim() || typeof title !== 'string' || !title.trim()) {
      res.status(400).json({ error: 'Kode dan judul kupon/reward wajib diisi.' });
      return;
    }
    const db = getServerDb();
    const company = db.b2bCompanies.find((c) => c.id === Number(companyId));
    if (!company) {
      res.status(404).json({ error: 'Pelanggan penerima kupon tidak ditemukan.' });
      return;
    }
    if (!company.isCustomer) {
      res.status(400).json({ error: 'Kupon & diskon loyalitas hanya berlaku untuk customer perusahaan B2B.' });
      return;
    }
    const list = Array.isArray(db.couponRedemptions) ? db.couponRedemptions : [];
    const nextId = list.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
    const nowMs = Date.now();
    const normalizedTarget =
      targetTier === 'ALL' || !targetTier ? 'ALL' : normalizeServerLoyaltyTier(String(targetTier));
    const record = {
      id: nextId,
      code: code.trim().toUpperCase(),
      title: title.trim(),
      kind: kind === 'reward' ? 'reward' : 'discount',
      targetTier: normalizedTarget,
      companyId: company.id,
      ptName: company.ptName,
      discountPercent: Math.min(80, Math.max(0, Number(discountPercent) || 0)),
      status: 'Diterbitkan',
      requiresAdminApproval: true,
      approvedByAdmin: req.authUser?.identifier || '@admin',
      approvedAt: formatNowLabel(),
      issuedAt: formatNowLabel(),
      issuedAtMs: nowMs,
      redeemedAt: undefined,
      redeemedAtMs: null,
    };
    db.couponRedemptions = [record, ...list];
    saveServerDb(db);
    res.status(201).json({ ok: true, record, db: sanitizeDbForInternalClient(db) });
  });

  app.post('/api/crm/coupons/:id/redeem', requireRole(['staff', 'admin']), (req, res) => {
    const couponId = Number(req.params.id);
    const { orderNumber } = req.body || {};
    const db = getServerDb();
    const target = (db.couponRedemptions || []).find((c) => Number(c.id) === couponId);
    if (!target) {
      res.status(404).json({ error: 'Kupon / reward tidak ditemukan.' });
      return;
    }
    target.status = 'Digunakan';
    target.orderNumber = typeof orderNumber === 'string' ? orderNumber.trim() : '';
    target.redeemedAt = formatNowLabel();
    target.redeemedAtMs = Date.now();
    saveServerDb(db);
    res.json({ ok: true, record: target, db: sanitizeDbForInternalClient(db) });
  });

  app.post('/api/crm/email-campaigns', requireRole(['staff', 'admin']), (req: AuthenticatedRequest, res) => {
    const {
      name,
      subject,
      targetSegment,
      targetProductCategory,
      recipientCompanyIds,
      sentCount,
      failedCount,
      openedCount,
      clickedCount,
      respondedCount,
      unsubscribedCount,
      convertedCount,
      trackingSupported,
      notes,
    } = req.body || {};
    if (typeof name !== 'string' || !name.trim() || typeof subject !== 'string' || !subject.trim()) {
      res.status(400).json({ error: 'Nama kampanye dan subjek email wajib diisi.' });
      return;
    }
    const db = getServerDb();
    const list = Array.isArray(db.emailCampaigns) ? db.emailCampaigns : [];
    const nextId = list.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
    const nowMs = Date.now();
    const recipients = Array.isArray(recipientCompanyIds)
      ? recipientCompanyIds.map((x) => Number(x)).filter((n) => Number.isFinite(n))
      : [];
    const sCount = Math.max(0, Number(sentCount ?? recipients.length) || 0);
    const record = {
      id: nextId,
      campaignCode: `CMP-${new Date(nowMs).getFullYear()}-${String(nextId).padStart(3, '0')}`,
      name: name.trim(),
      subject: subject.trim(),
      targetSegment: targetSegment || 'ALL',
      targetProductCategory: typeof targetProductCategory === 'string' ? targetProductCategory.trim() : '',
      recipientCompanyIds: recipients,
      sentCount: sCount,
      failedCount: Math.max(0, Number(failedCount) || 0),
      openedCount: trackingSupported ? Math.min(sCount, Math.max(0, Number(openedCount) || 0)) : 0,
      clickedCount: trackingSupported ? Math.min(sCount, Math.max(0, Number(clickedCount) || 0)) : 0,
      respondedCount: Math.min(sCount, Math.max(0, Number(respondedCount) || 0)),
      unsubscribedCount: Math.min(sCount, Math.max(0, Number(unsubscribedCount) || 0)),
      convertedCount: Math.min(sCount, Math.max(0, Number(convertedCount) || 0)),
      trackingSupported: Boolean(trackingSupported),
      notes: typeof notes === 'string' ? notes.trim() : '',
      createdBy: req.authUser?.identifier || 'Staff',
      sentAt: formatNowLabel(),
      sentAtMs: nowMs,
    };
    db.emailCampaigns = [record, ...list];
    saveServerDb(db);
    res.status(201).json({ ok: true, record, db: sanitizeDbForInternalClient(db) });
  });

  app.patch('/api/crm/email-campaigns/:id/metrics', requireRole(['staff', 'admin']), (req, res) => {
    const id = Number(req.params.id);
    const db = getServerDb();
    const camp = (db.emailCampaigns || []).find((c) => Number(c.id) === id);
    if (!camp) {
      res.status(404).json({ error: 'Kampanye email tidak ditemukan.' });
      return;
    }
    const patch = req.body || {};
    for (const field of [
      'sentCount',
      'failedCount',
      'openedCount',
      'clickedCount',
      'respondedCount',
      'unsubscribedCount',
      'convertedCount',
    ]) {
      if (field in patch && Number.isFinite(Number(patch[field]))) {
        camp[field] = Math.max(0, Number(patch[field]));
      }
    }
    if ('trackingSupported' in patch) {
      camp.trackingSupported = Boolean(patch.trackingSupported);
    }
    saveServerDb(db);
    res.json({ ok: true, record: camp, db: sanitizeDbForInternalClient(db) });
  });

  app.post('/api/crm/website-promos', requireRole(['admin']), (req, res) => {
    const { code, title, description, targetTier, discountPercent } = req.body || {};
    if (typeof code !== 'string' || !code.trim() || typeof title !== 'string' || !title.trim()) {
      res.status(400).json({ error: 'Kode dan judul promo website wajib diisi.' });
      return;
    }
    const db = getServerDb();
    const list = Array.isArray(db.websitePromos) ? db.websitePromos : [];
    const nextId = list.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
    const nowMs = Date.now();
    const promo = {
      id: nextId,
      code: code.trim().toUpperCase(),
      title: title.trim(),
      description: typeof description === 'string' ? description.trim() : '',
      targetTier:
        targetTier === 'ALL' || !targetTier ? 'ALL' : normalizeServerLoyaltyTier(String(targetTier)),
      discountPercent: Math.min(80, Math.max(0, Number(discountPercent) || 0)),
      isActive: true,
      viewsCount: 0,
      clicksCount: 0,
      redemptionsCount: 0,
      createdAt: formatNowLabel(),
      createdAtMs: nowMs,
    };
    db.websitePromos = [promo, ...list];
    saveServerDb(db);
    res.status(201).json({ ok: true, promo, db: sanitizeDbForInternalClient(db) });
  });

  app.post('/api/crm/website-events', requireRole(['staff', 'admin']), (req, res) => {
    const {
      eventType,
      promoId,
      productId,
      companyId,
      utm_source,
      utm_medium,
      utm_campaign,
      linkedOrderNumber,
    } = req.body || {};
    const validEvents = ['promo_view', 'promo_click', 'product_view', 'wishlist_add', 'cart_add'];
    if (!validEvents.includes(eventType)) {
      res.status(400).json({ error: 'Jenis event website tidak valid.' });
      return;
    }
    const db = getServerDb();
    const promos = Array.isArray(db.websitePromos) ? db.websitePromos : [];
    const events = Array.isArray(db.websiteEngagementEvents) ? db.websiteEngagementEvents : [];
    const promo = promoId ? promos.find((p) => Number(p.id) === Number(promoId)) : undefined;
    const product = productId ? db.products.find((p) => p.id === Number(productId)) : undefined;
    const company = companyId ? db.b2bCompanies.find((c) => c.id === Number(companyId)) : undefined;

    if (promo) {
      if (eventType === 'promo_view') promo.viewsCount = Number(promo.viewsCount || 0) + 1;
      if (eventType === 'promo_click') promo.clicksCount = Number(promo.clicksCount || 0) + 1;
      if (linkedOrderNumber) promo.redemptionsCount = Number(promo.redemptionsCount || 0) + 1;
    }

    const nextId = events.reduce((m, e) => Math.max(m, Number(e.id) || 0), 0) + 1;
    const nowMs = Date.now();
    const record = {
      id: nextId,
      eventType,
      promoId: promo ? Number(promo.id) : undefined,
      promoCode: promo ? String(promo.code) : undefined,
      productId: product ? product.id : undefined,
      productName: product ? product.name : undefined,
      companyId: company ? company.id : undefined,
      ptName: company ? company.ptName : undefined,
      utm_source: typeof utm_source === 'string' ? utm_source.trim() : undefined,
      utm_medium: typeof utm_medium === 'string' ? utm_medium.trim() : undefined,
      utm_campaign: typeof utm_campaign === 'string' ? utm_campaign.trim() : undefined,
      linkedOrderNumber:
        company && typeof linkedOrderNumber === 'string' && linkedOrderNumber.trim()
          ? linkedOrderNumber.trim()
          : undefined,
      createdAt: formatNowLabel(),
      createdAtMs: nowMs,
    };
    db.websiteEngagementEvents = [record, ...events];
    saveServerDb(db);
    res.status(201).json({ ok: true, event: record, db: sanitizeDbForInternalClient(db) });
  });

  app.post('/api/crm/surveys', requireRole(['staff', 'admin']), (req: AuthenticatedRequest, res) => {
    const { companyId, csatScore, npsScore, cesScore, comment, surveyDate } = req.body || {};
    const db = getServerDb();
    const company = db.b2bCompanies.find((c) => c.id === Number(companyId));
    if (!company) {
      res.status(404).json({ error: 'Pelanggan responden survei tidak ditemukan.' });
      return;
    }
    const csat = Number(csatScore);
    const nps = Number(npsScore);
    const ces = Number(cesScore);
    if (
      !Number.isFinite(csat) ||
      csat < 1 ||
      csat > 5 ||
      !Number.isFinite(nps) ||
      nps < 0 ||
      nps > 10 ||
      !Number.isFinite(ces) ||
      ces < 1 ||
      ces > 5
    ) {
      res.status(400).json({ error: 'Skor survei di luar rentang valid (CSAT 1-5, NPS 0-10, CES 1-5).' });
      return;
    }
    const list = Array.isArray(db.customerSurveys) ? db.customerSurveys : [];
    const nextId = list.reduce((m, s) => Math.max(m, Number(s.id) || 0), 0) + 1;
    const isoDate =
      typeof surveyDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(surveyDate)
        ? surveyDate
        : new Date().toISOString().slice(0, 10);
    const parsedMs = Date.parse(`${isoDate}T12:00:00+07:00`);
    const record = {
      id: nextId,
      companyId: company.id,
      ptName: company.ptName,
      csatScore: csat,
      npsScore: nps,
      cesScore: ces,
      comment: typeof comment === 'string' ? comment.trim() : '',
      surveyDate: isoDate,
      surveyDateMs: Number.isFinite(parsedMs) ? parsedMs : Date.now(),
      createdBy: req.authUser?.identifier || 'Staff',
    };
    db.customerSurveys = [record, ...list];
    saveServerDb(db);
    res.status(201).json({ ok: true, record, db: sanitizeDbForInternalClient(db) });
  });

  app.post('/api/crm/complaints', requireRole(['staff', 'admin']), (req: AuthenticatedRequest, res) => {
    const { companyId, category, description, assignedTo } = req.body || {};
    const db = getServerDb();
    const company = db.b2bCompanies.find((c) => c.id === Number(companyId));
    if (!company) {
      res.status(404).json({ error: 'Pelanggan terkait keluhan tidak ditemukan.' });
      return;
    }
    if (typeof description !== 'string' || description.trim().length < 5) {
      res.status(400).json({ error: 'Deskripsi keluhan minimal 5 karakter.' });
      return;
    }
    const list = Array.isArray(db.customerComplaints) ? db.customerComplaints : [];
    const nextId = list.reduce((m, c) => Math.max(m, Number(c.id) || 0), 0) + 1;
    const nowMs = Date.now();
    const record = {
      id: nextId,
      ticketCode: `CMP-TKT-${String(nextId).padStart(4, '0')}`,
      companyId: company.id,
      ptName: company.ptName,
      category: typeof category === 'string' && category.trim() ? category.trim() : 'Layanan & Produk',
      description: description.trim(),
      status: 'Terbuka',
      openedAt: formatNowLabel(),
      openedAtMs: nowMs,
      resolvedAt: undefined,
      resolvedAtMs: null,
      assignedTo:
        typeof assignedTo === 'string' && assignedTo.trim()
          ? assignedTo.trim()
          : company.assignedStaff || req.authUser?.identifier || 'A',
    };
    db.customerComplaints = [record, ...list];
    saveServerDb(db);
    res.status(201).json({ ok: true, record, db: sanitizeDbForInternalClient(db) });
  });

  app.patch('/api/crm/complaints/:id', requireRole(['staff', 'admin']), (req, res) => {
    const id = Number(req.params.id);
    const { status } = req.body || {};
    if (!['Terbuka', 'Diproses', 'Selesai'].includes(status)) {
      res.status(400).json({ error: 'Status keluhan harus Terbuka, Diproses, atau Selesai.' });
      return;
    }
    const db = getServerDb();
    const ticket = (db.customerComplaints || []).find((c) => Number(c.id) === id);
    if (!ticket) {
      res.status(404).json({ error: 'Tiket keluhan tidak ditemukan.' });
      return;
    }
    ticket.status = status;
    if (status === 'Selesai') {
      ticket.resolvedAt = formatNowLabel();
      ticket.resolvedAtMs = Date.now();
    } else {
      ticket.resolvedAt = undefined;
      ticket.resolvedAtMs = null;
    }
    saveServerDb(db);
    res.json({ ok: true, record: ticket, db: sanitizeDbForInternalClient(db) });
  });

  app.put('/api/crm/early-warning/thresholds', requireRole(['admin']), (req: AuthenticatedRequest, res) => {
    const incoming = req.body?.thresholds;
    if (!incoming || typeof incoming !== 'object') {
      res.status(400).json({ error: 'Konfigurasi batas peringatan tidak valid.' });
      return;
    }
    const db = getServerDb();
    db.earlyWarningThresholds = {
      ...db.earlyWarningThresholds,
      furnitureInactivityDays: Math.max(60, Number(incoming.furnitureInactivityDays) || 180),
      loyalInactivityDays: Math.max(45, Number(incoming.loyalInactivityDays) || 120),
      frequencyDropPct: Math.max(5, Math.min(95, Number(incoming.frequencyDropPct) || 30)),
      retentionDropPct: Math.max(1, Math.min(90, Number(incoming.retentionDropPct) || 10)),
      emailOpenDropPct: Math.max(5, Math.min(95, Number(incoming.emailOpenDropPct) || 25)),
      complaintSpikePct: Math.max(5, Math.min(200, Number(incoming.complaintSpikePct) || 25)),
      updatedAt: formatNowLabel(),
      updatedBy: req.authUser?.identifier || '@admin',
    };
    saveServerDb(db);
    res.json({ ok: true, thresholds: db.earlyWarningThresholds, db: sanitizeDbForInternalClient(db) });
  });

  app.patch('/api/crm/early-warning/cases', requireRole(['staff', 'admin']), (req: AuthenticatedRequest, res) => {
    const {
      alertKey,
      companyId,
      companyName,
      issueType,
      decliningIndicator,
      prevValue,
      currValue,
      pctChange,
      severity,
      recommendedAction,
      handlingStatus,
      handlingNotes,
    } = req.body || {};
    if (typeof alertKey !== 'string' || !alertKey.trim()) {
      res.status(400).json({ error: 'Kunci peringatan (alertKey) wajib disertakan.' });
      return;
    }
    if (!['Baru', 'Ditindaklanjuti', 'Selesai', 'Diabaikan'].includes(handlingStatus)) {
      res.status(400).json({ error: 'Status penanganan peringatan tidak valid.' });
      return;
    }
    const db = getServerDb();
    const list = Array.isArray(db.earlyWarningCases) ? [...db.earlyWarningCases] : [];
    const nowMs = Date.now();
    const existingIdx = list.findIndex((c) => c.alertKey === alertKey);
    if (existingIdx >= 0) {
      list[existingIdx] = {
        ...list[existingIdx],
        handlingStatus,
        handlingNotes: typeof handlingNotes === 'string' ? handlingNotes.trim() : String(list[existingIdx].handlingNotes || ''),
        updatedBy: req.authUser?.identifier || 'Staff',
        updatedAtMs: nowMs,
      };
    } else {
      const nextId = list.reduce((m, c) => Math.max(m, Number(c.id) || 0), 0) + 1;
      list.unshift({
        id: nextId,
        alertKey: alertKey.trim(),
        companyId: Number(companyId) || 0,
        companyName: typeof companyName === 'string' ? companyName : '-',
        issueType: typeof issueType === 'string' ? issueType : '-',
        decliningIndicator: typeof decliningIndicator === 'string' ? decliningIndicator : '-',
        prevValue: typeof prevValue === 'string' ? prevValue : '-',
        currValue: typeof currValue === 'string' ? currValue : '-',
        pctChange: typeof pctChange === 'number' ? pctChange : null,
        severity: ['Informasi', 'Warning', 'Critical'].includes(severity) ? severity : 'Warning',
        recommendedAction: typeof recommendedAction === 'string' ? recommendedAction : '',
        alertDate: formatNowLabel(),
        alertDateMs: nowMs,
        handlingStatus,
        handlingNotes: typeof handlingNotes === 'string' ? handlingNotes.trim() : '',
        updatedBy: req.authUser?.identifier || 'Staff',
        updatedAtMs: nowMs,
      });
    }
    db.earlyWarningCases = list;
    saveServerDb(db);
    res.json({ ok: true, db: sanitizeDbForInternalClient(db) });
  });

  app.post('/api/internal/feedback', requireRole(['staff', 'admin']), (req, res) => {
    const { title, category, message } = req.body || {};
    if (typeof title !== 'string' || title.trim().length < 3 || title.trim().length > 140) {
      res.status(400).json({ error: 'Judul masukan wajib diisi (3 - 140 karakter).' });
      return;
    }
    if (
      typeof category !== 'string' ||
      !(ANONYMOUS_CATEGORIES as readonly string[]).includes(category)
    ) {
      res.status(400).json({ error: 'Kategori masukan tidak valid.' });
      return;
    }
    if (typeof message !== 'string' || message.trim().length < 5 || message.trim().length > 4000) {
      res.status(400).json({ error: 'Isi pesan masukan wajib diisi (5 - 4000 karakter).' });
      return;
    }

    const created = appendAnonymousFeedback({
      title: title.trim(),
      category: category as AnonymousCategory,
      message: message.trim(),
    });

    res.status(201).json({
      ok: true,
      id: created.id,
      createdAt: created.createdAt,
      status: created.status,
    });
  });

  // =========================================================================
  // 3. ADMIN EXECUTIVE ROUTES (ROLE: 'admin')
  // =========================================================================
  app.get('/api/admin/sales', requireRole(['admin']), (req, res) => {
    const rawPeriod = String(req.query.period || 'all');
    const period = (['all', 'daily', 'weekly', 'monthly', 'yearly', 'custom'].includes(rawPeriod)
      ? rawPeriod
      : 'all') as 'all' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';
    const start = typeof req.query.start === 'string' ? req.query.start : '';
    const end = typeof req.query.end === 'string' ? req.query.end : '';

    const db = getServerDb();
    const analytics = computeAdminSalesAnalytics(db, period, start, end);
    res.json(analytics);
  });

  app.get('/api/admin/purchase-insights', requireRole(['admin']), (req, res) => {
    const rawPeriod = String(req.query.period || 'all');
    const period = (['all', 'daily', 'weekly', 'monthly', 'yearly', 'custom'].includes(rawPeriod)
      ? rawPeriod
      : 'all') as 'all' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';
    const start = typeof req.query.start === 'string' ? req.query.start : '';
    const end = typeof req.query.end === 'string' ? req.query.end : '';

    const db = getServerDb();
    const insights = computeAdminPurchaseInsights(db, period, start, end);
    res.json(insights);
  });

  app.get('/api/admin/employees', requireRole(['admin']), (_req, res) => {
    const db = getServerDb();
    const employees = db.users
      .filter((u) => u.role === 'staff')
      .map((u) => ({
        id: u.id,
        employeeCode: u.employeeCode,
        username: u.identifier,
        fullName: u.fullName,
        email: u.email,
        phone: u.phone,
        department: u.department,
        position: u.position,
        monthlyTaskTarget: u.monthlyTaskTarget,
        status: u.status,
        hasPassword: Boolean(u.passwordHash),
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
      }));
    res.json({ employees });
  });

  app.post('/api/admin/employees', requireRole(['admin']), (req, res) => {
    const {
      username,
      fullName,
      email,
      phone,
      department,
      position,
      monthlyTaskTarget,
      password,
    } = req.body || {};

    if (typeof username !== 'string' || !username.trim()) {
      res.status(400).json({ error: 'Username karyawan wajib diisi.' });
      return;
    }
    if (typeof fullName !== 'string' || !fullName.trim()) {
      res.status(400).json({ error: 'Nama lengkap karyawan wajib diisi.' });
      return;
    }
    if (typeof password !== 'string' || password.trim().length < 6) {
      res.status(400).json({ error: 'Kata sandi awal minimal 6 karakter.' });
      return;
    }

    const cleanUsername = username.trim();
    const db = getServerDb();
    if (
      db.users.some(
        (u) =>
          u.identifier.toLowerCase() === cleanUsername.toLowerCase() ||
          (email && u.email.toLowerCase() === String(email).trim().toLowerCase())
      )
    ) {
      res.status(409).json({ error: 'Username atau email sudah digunakan akun lain.' });
      return;
    }

    const nextId = db.users.reduce((m, u) => Math.max(m, u.id), 0) + 1;
    const todayIso = new Date().toISOString().slice(0, 10);
    const { salt, hash } = hashPassword(password.trim());

    const created: ServerUserRecord = {
      id: nextId,
      employeeCode: `EMP-${cleanUsername.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || nextId}`,
      identifier: cleanUsername,
      fullName: fullName.trim(),
      email:
        typeof email === 'string' && email.trim()
          ? email.trim().toLowerCase()
          : `${cleanUsername.toLowerCase()}@ruangrupaliving.id`,
      phone: typeof phone === 'string' && phone.trim() ? phone.trim() : '-',
      role: 'staff',
      department: typeof department === 'string' && department.trim() ? department.trim() : 'Corporate Furniture Sales',
      position: typeof position === 'string' && position.trim() ? position.trim() : 'Konsultan Furnitur',
      monthlyTaskTarget: Math.max(1, Math.round(Number(monthlyTaskTarget) || 8)),
      status: 'Active',
      passwordSalt: salt,
      passwordHash: hash,
      tokenVersion: 1,
      createdAt: todayIso,
      updatedAt: todayIso,
    };

    db.users.push(created);
    saveServerDb(db);

    res.status(201).json({
      employee: {
        id: created.id,
        employeeCode: created.employeeCode,
        username: created.identifier,
        fullName: created.fullName,
        email: created.email,
        phone: created.phone,
        department: created.department,
        position: created.position,
        monthlyTaskTarget: created.monthlyTaskTarget,
        status: created.status,
        hasPassword: true,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt,
      },
    });
  });

  app.patch('/api/admin/employees/:id', requireRole(['admin']), (req, res) => {
    const empId = Number(req.params.id);
    const db = getServerDb();
    const emp = db.users.find((u) => u.id === empId && u.role === 'staff');
    if (!emp) {
      res.status(404).json({ error: 'Akun karyawan tidak ditemukan.' });
      return;
    }

    const { username, fullName, email, phone, department, position, monthlyTaskTarget, status } =
      req.body || {};

    if (typeof username === 'string' && username.trim()) {
      const nextUsername = username.trim();
      const duplicate = db.users.some(
        (u) => u.id !== emp.id && u.identifier.toLowerCase() === nextUsername.toLowerCase()
      );
      if (duplicate) {
        res.status(409).json({ error: 'Username sudah dipakai oleh pengguna lain.' });
        return;
      }
      emp.identifier = nextUsername;
    }
    if (typeof fullName === 'string' && fullName.trim()) emp.fullName = fullName.trim();
    if (typeof email === 'string' && email.trim()) emp.email = email.trim().toLowerCase();
    if (typeof phone === 'string') emp.phone = phone.trim() || '-';
    if (typeof department === 'string' && department.trim()) emp.department = department.trim();
    if (typeof position === 'string' && position.trim()) emp.position = position.trim();
    if (monthlyTaskTarget !== undefined) {
      emp.monthlyTaskTarget = Math.max(1, Math.round(Number(monthlyTaskTarget) || 8));
    }
    if (status === 'Active' || status === 'Inactive') {
      if (emp.status !== status) {
        emp.status = status;
        if (status === 'Inactive') {
          emp.tokenVersion = (emp.tokenVersion || 1) + 1;
        }
      }
    }
    emp.updatedAt = new Date().toISOString().slice(0, 10);

    saveServerDb(db);
    res.json({
      employee: {
        id: emp.id,
        employeeCode: emp.employeeCode,
        username: emp.identifier,
        fullName: emp.fullName,
        email: emp.email,
        phone: emp.phone,
        department: emp.department,
        position: emp.position,
        monthlyTaskTarget: emp.monthlyTaskTarget,
        status: emp.status,
        hasPassword: Boolean(emp.passwordHash),
        createdAt: emp.createdAt,
        updatedAt: emp.updatedAt,
      },
    });
  });

  app.post('/api/admin/employees/:id/reset-password', requireRole(['admin']), (req, res) => {
    const empId = Number(req.params.id);
    const { newPassword } = req.body || {};
    if (typeof newPassword !== 'string' || newPassword.trim().length < 6) {
      res.status(400).json({ error: 'Kata sandi baru minimal 6 karakter.' });
      return;
    }

    const db = getServerDb();
    const emp = db.users.find((u) => u.id === empId && u.role === 'staff');
    if (!emp) {
      res.status(404).json({ error: 'Akun karyawan tidak ditemukan.' });
      return;
    }

    const { salt, hash } = hashPassword(newPassword.trim());
    emp.passwordSalt = salt;
    emp.passwordHash = hash;
    emp.tokenVersion = (emp.tokenVersion || 1) + 1;
    emp.updatedAt = new Date().toISOString().slice(0, 10);
    saveServerDb(db);

    res.json({ ok: true, username: emp.identifier });
  });

  function listCustomerCompanyLinks(db: ServerCrmDatabase) {
    return db.users
      .filter((u) => u.role === 'customer')
      .map((u) => ({
        userId: u.id,
        username: u.identifier,
        fullName: u.fullName,
        email: u.email,
        approvedPtName: getApprovedCompany(db, u)?.ptName || '',
        requestedPtName: u.companyRequest?.ptName || '',
        requestedAtMs: u.companyRequest?.requestedAtMs || null,
      }));
  }

  app.get('/api/admin/company-links', requireRole(['admin']), (_req, res) => {
    res.json({ links: listCustomerCompanyLinks(getServerDb()) });
  });

  app.patch('/api/admin/company-links/:userId', requireRole(['admin']), (req: AuthenticatedRequest, res) => {
    const { action, ptName } = req.body || {};
    const db = getServerDb();
    const user = db.users.find((u) => u.id === Number(req.params.userId) && u.role === 'customer');
    if (!user) {
      res.status(404).json({ error: 'Akun pelanggan tidak ditemukan.' });
      return;
    }
    if (action === 'approve') {
      const request = user.companyRequest;
      // The admin approves the name on screen; refuse if the request changed meanwhile
      if (!request || request.ptName !== ptName) {
        res.status(409).json({ error: 'Pengajuan sudah berubah. Muat ulang lalu periksa lagi.' });
        return;
      }
      const previous = user.approvedCompany;
      user.approvedCompany = {
        id: request.id,
        ptName: request.ptName,
        approvedBy: req.authUser!.identifier,
        approvedAtMs: Date.now(),
      };
      if (!getApprovedCompany(db, user)) {
        user.approvedCompany = previous;
        res.status(409).json({ error: 'Perusahaan ini tidak lagi aktif sebagai klien resmi.' });
        return;
      }
      user.companyRequest = undefined;
    } else if (action === 'reject') {
      user.companyRequest = undefined;
    } else if (action === 'unlink') {
      user.approvedCompany = undefined;
    } else {
      res.status(400).json({ error: 'Tindakan tidak valid.' });
      return;
    }
    saveServerDb(db);
    res.json({ links: listCustomerCompanyLinks(db) });
  });

  app.get('/api/admin/performance', requireRole(['admin']), (req, res) => {
    const rawPeriod = String(req.query.period || '30d');
    const period = (['7d', '30d', '1y', 'custom'].includes(rawPeriod)
      ? rawPeriod
      : '30d') as '7d' | '30d' | '1y' | 'custom';
    const start = typeof req.query.start === 'string' ? req.query.start : '';
    const end = typeof req.query.end === 'string' ? req.query.end : '';
    const employee = typeof req.query.employee === 'string' ? req.query.employee : 'ALL';

    const db = getServerDb();
    const perf = computeAdminEmployeePerformance(db, period, start, end, employee);
    res.json(perf);
  });

  app.get('/api/admin/feedback', requireRole(['admin']), (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : 'ALL';
    const category = typeof req.query.category === 'string' ? req.query.category : 'ALL';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const items = listAnonymousFeedback({ status, category, q });
    res.json({ items });
  });

  app.patch('/api/admin/feedback/:id', requireRole(['admin']), (req, res) => {
    const feedbackId = String(req.params.id || '').trim();
    const { status, followUpNote } = req.body || {};
    if (!['Baru', 'Diproses', 'Selesai'].includes(status)) {
      res.status(400).json({ error: 'Status masukan harus Baru, Diproses, atau Selesai.' });
      return;
    }
    const updated = updateAnonymousFeedbackStatus(feedbackId, {
      status: status as AnonymousStatus,
      followUpNote: typeof followUpNote === 'string' ? followUpNote : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: 'Data masukan anonim tidak ditemukan.' });
      return;
    }
    res.json({ item: updated });
  });

  app.get('/api/admin/work-notifications', requireRole(['admin']), (_req, res) => {
    const db = getServerDb();
    const nowMs = Date.now();
    const synced = syncOverdueWorkNotifications(
      db.workSchedules || [],
      db.workNotifications || [],
      nowMs
    );
    if (JSON.stringify(synced) !== JSON.stringify(db.workNotifications || [])) {
      db.workNotifications = synced;
      saveServerDb(db);
    }

    const activeOverdue = synced.filter((n) => !n.isResolved);
    const unreadCount = activeOverdue.filter((n) => !n.isRead).length;
    const byPicMap = new Map<
      string,
      { picUsername: string; picFullName: string; overdueCount: number; unreadCount: number }
    >();

    for (const n of activeOverdue) {
      const prev = byPicMap.get(n.picUsername) || {
        picUsername: n.picUsername,
        picFullName: n.picFullName,
        overdueCount: 0,
        unreadCount: 0,
      };
      prev.overdueCount += 1;
      if (!n.isRead) prev.unreadCount += 1;
      byPicMap.set(n.picUsername, prev);
    }

    res.json({
      notifications: synced,
      overdueCount: activeOverdue.length,
      unreadCount,
      summaryByPic: Array.from(byPicMap.values()).sort(
        (a, b) => b.overdueCount - a.overdueCount
      ),
    });
  });

  app.post('/api/admin/work-notifications/:id/read', requireRole(['admin']), (req, res) => {
    const notifId = Number(req.params.id);
    const db = getServerDb();
    const target = (db.workNotifications || []).find((n) => n.id === notifId);
    if (!target) {
      res.status(404).json({ error: 'Notifikasi pekerjaan tidak ditemukan.' });
      return;
    }
    target.isRead = true;
    saveServerDb(db);
    res.json({ ok: true, notification: target });
  });

  app.post('/api/admin/work-notifications/read-all', requireRole(['admin']), (_req, res) => {
    const db = getServerDb();
    (db.workNotifications || []).forEach((n) => {
      n.isRead = true;
    });
    saveServerDb(db);
    res.json({ ok: true });
  });

  app.post('/api/admin/work-schedules/:id/resolve', requireRole(['admin']), (req, res) => {
    const scheduleId = Number(req.params.id);
    const db = getServerDb();
    const sched = (db.workSchedules || []).find((s) => s.id === scheduleId);
    if (!sched) {
      res.status(404).json({ error: 'Jadwal kerja tidak ditemukan.' });
      return;
    }
    sched.status = 'Selesai';
    sched.completedAt = formatNowLabel();
    sched.completedAtMs = Date.now();
    (db.workNotifications || []).forEach((n) => {
      if (n.scheduleId === scheduleId) {
        n.isResolved = true;
        n.isRead = true;
      }
    });
    saveServerDb(db);
    res.json({ ok: true, schedule: sched });
  });

  // =========================================================================
  // 4. GITHUB SYNC & CODE BUNDLE EXPORT ROUTES
  // =========================================================================
  app.get('/api/github/status', requireRole(['admin']), (_req, res) => {
    const cfg = getGithubConfig();
    const files = collectWorkspaceFiles();
    res.json({
      ...cfg,
      localFileCount: files.length,
    });
  });

  app.post('/api/github/push', requireRole(['admin']), async (req, res) => {
    if (
      !isSameOriginCookieMutation(req) ||
      req.headers['x-requested-with'] !== 'XMLHttpRequest'
    ) {
      res.status(403).json({ error: 'Permintaan lintas origin tidak diizinkan.' });
      return;
    }
    try {
      const { branch, commitMessage } = req.body || {};
      const result = await pushWorkspaceToGithub({
        branch: typeof branch === 'string' ? branch : undefined,
        commitMessage: typeof commitMessage === 'string' ? commitMessage : undefined,
      });
      res.json(result);
    } catch (err) {
      const errorObj = err as Error & { status?: number };
      const status =
        typeof errorObj.status === 'number' && errorObj.status >= 400 && errorObj.status < 600
          ? errorObj.status
          : 500;
      res.status(status).json({
        error: errorObj.message || 'Gagal mengunggah kode ke GitHub.',
      });
    }
  });

  app.get('/api/github/bundle', requireRole(['admin']), (req, res) => {
    if (!isSameOriginCookieMutation(req)) {
      res.status(403).json({ error: 'Permintaan lintas origin tidak diizinkan.' });
      return;
    }
    const cfg = getGithubConfig();
    const zipBuffer = buildWorkspaceZipBuffer();
    const safeName = `${cfg.repo.replace(/[^A-Za-z0-9._-]/g, '_')}-updated.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  });

  return app;
}
