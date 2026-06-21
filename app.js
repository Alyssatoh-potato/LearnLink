/* ============================================================
   BrightPath — Tuition Management
   Firebase Auth + Firestore · Role-based access (admin/tutor/student)
   ============================================================ */
import { auth, db, googleProvider, ADMIN_EMAILS } from "./firebase-config.js";
import {
  onAuthStateChanged, signOut,
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signInWithPopup, updateProfile
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc,
  onSnapshot, query, where, getDocs, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TIMES = ['09:00', '10:30', '13:00', '14:30', '16:00', '17:30'];
const SUBJECTS = ['Mathematics', 'English', 'Physics', 'Chemistry', 'Biology', 'Economics', 'Computing'];
const PALETTE = ['#2f6bff', '#18c29c', '#7c4dff', '#5b8bff', '#4dd9b8', '#a07bff'];

/* ---------- State ---------- */
const cache = { tutors: [], students: [], sessions: [], users: [] };
let me = null;             // { uid, email, name, role, tutorId, studentId }
let current = 'dashboard';
let listeners = [];

/* ---------- DOM helpers ---------- */
const $ = (sel, el = document) => el.querySelector(sel);
const initials = (name) => (name || '?').split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tutorById = (id) => cache.tutors.find(t => t.id === id);
const studentById = (id) => cache.students.find(s => s.id === id);

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(t._tid); t._tid = setTimeout(() => { t.hidden = true; }, 2400);
}
function showLoader(on) { $('#loader').hidden = !on; }

/* ============================================================
   AUTH
   ============================================================ */
let authMode = 'signin'; // or 'signup'

function setAuthMode(mode) {
  authMode = mode;
  const signup = mode === 'signup';
  $('#authTitle').textContent = signup ? 'Create your account' : 'Welcome back';
  $('#authSubtitle').textContent = signup ? 'Join BrightPath in a few seconds' : 'Sign in to your BrightPath account';
  $('#authSubmit').textContent = signup ? 'Create Account' : 'Sign In';
  $('#nameField').hidden = !signup;
  $('#roleField').hidden = !signup;
  $('#toggleText').textContent = signup ? 'Already have an account?' : 'New to BrightPath?';
  $('#toggleMode').textContent = signup ? 'Sign in' : 'Create an account';
  authError('');
}
function authError(msg) {
  const el = $('#authError');
  el.textContent = msg; el.hidden = !msg;
}
function prettyAuthError(e) {
  const map = {
    'auth/invalid-credential': 'Incorrect email or password.',
    'auth/invalid-email': 'That email address looks invalid.',
    'auth/email-already-in-use': 'An account with this email already exists.',
    'auth/weak-password': 'Password should be at least 6 characters.',
    'auth/popup-closed-by-user': 'Google sign-in was cancelled.',
    'auth/unauthorized-domain': 'This domain isn’t authorised in Firebase. Serve the app from localhost.',
  };
  return map[e?.code] || e?.message || 'Something went wrong.';
}

$('#toggleMode').onclick = () => setAuthMode(authMode === 'signin' ? 'signup' : 'signin');

$('#authSubmit').onclick = async () => {
  const email = $('#authEmail').value.trim();
  const password = $('#authPassword').value;
  if (!email || !password) return authError('Email and password are required.');
  authError(''); showLoader(true);
  try {
    if (authMode === 'signup') {
      const name = $('#authName').value.trim();
      if (!name) { showLoader(false); return authError('Please enter your name.'); }
      const role = $('#authRole').value; // student | tutor (admin only via ADMIN_EMAILS)
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(cred.user, { displayName: name });
      await provisionUser(cred.user, { name, role });
    } else {
      await signInWithEmailAndPassword(auth, email, password);
    }
  } catch (e) {
    showLoader(false);
    authError(prettyAuthError(e));
  }
};

$('#googleBtn').onclick = async () => {
  authError(''); showLoader(true);
  try {
    const cred = await signInWithPopup(auth, googleProvider);
    // New Google users have no profile doc yet — provision with default role.
    const existing = await getDoc(doc(db, 'users', cred.user.uid));
    if (!existing.exists()) {
      const role = $('#roleField').hidden ? 'student' : $('#authRole').value;
      await provisionUser(cred.user, { name: cred.user.displayName || 'New User', role });
    }
  } catch (e) {
    showLoader(false);
    authError(prettyAuthError(e));
  }
};

$('#signOutBtn').onclick = () => signOut(auth);

/* Create the user profile + a linked tutor/student record. */
async function provisionUser(user, { name, role }) {
  const isAdmin = ADMIN_EMAILS.includes((user.email || '').toLowerCase());
  const finalRole = isAdmin ? 'admin' : role;
  const profile = { uid: user.uid, name, email: user.email, role: finalRole, createdAt: serverTimestamp() };

  if (finalRole === 'tutor') {
    const ref = await addDoc(collection(db, 'tutors'), {
      name, subject: SUBJECTS[0], email: user.email,
      color: PALETTE[Math.floor(Math.random() * PALETTE.length)], uid: user.uid,
    });
    profile.tutorId = ref.id;
  } else if (finalRole === 'student') {
    const ref = await addDoc(collection(db, 'students'), {
      name, grade: 'Year 10', email: user.email, tutorId: null, uid: user.uid,
    });
    profile.studentId = ref.id;
  }
  await setDoc(doc(db, 'users', user.uid), profile);
}

onAuthStateChanged(auth, async (user) => {
  detachListeners();
  if (!user) {
    me = null;
    $('#authScreen').hidden = false;
    $('#appShell').hidden = true;
    showLoader(false);
    setAuthMode('signin');
    return;
  }
  showLoader(true);
  // Load (or wait for) the profile doc.
  let snap = await getDoc(doc(db, 'users', user.uid));
  if (!snap.exists()) {
    // Edge case: authed but no profile (e.g. created elsewhere) — provision as student.
    await provisionUser(user, { name: user.displayName || 'New User', role: 'student' });
    snap = await getDoc(doc(db, 'users', user.uid));
  }
  me = { uid: user.uid, ...snap.data() };
  $('#authScreen').hidden = true;
  $('#appShell').hidden = false;
  startApp();
});

/* ============================================================
   DATA — live Firestore listeners
   ============================================================ */
function detachListeners() { listeners.forEach(u => u()); listeners = []; }

function startApp() {
  buildNav();
  renderUserChip();
  $('#todayChip').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });

  const map = (snap) => snap.docs.map(d => ({ id: d.id, ...d.data() }));
  const cols = ['tutors', 'students', 'sessions'];
  if (me.role === 'admin') cols.push('users');

  let ready = 0;
  cols.forEach(name => {
    const unsub = onSnapshot(collection(db, name), (snap) => {
      cache[name] = map(snap);
      ready++;
      if (ready >= cols.length) { showLoader(false); rerender(); }
      else if (ready > cols.length) rerender();
    }, (err) => { console.error(err); showLoader(false); toast('Permission error: check Firestore rules'); });
    listeners.push(unsub);
  });
  go('dashboard');
}

/* ============================================================
   RBAC HELPERS
   ============================================================ */
const isAdmin = () => me.role === 'admin';
const isTutor = () => me.role === 'tutor';
const isStudent = () => me.role === 'student';

function visibleSessions() {
  if (isAdmin()) return cache.sessions;
  if (isTutor()) return cache.sessions.filter(s => s.tutorId === me.tutorId);
  return cache.sessions.filter(s => s.studentId === me.studentId);
}
function visibleStudents() {
  if (isAdmin()) return cache.students;
  if (isTutor()) return cache.students.filter(s => s.tutorId === me.tutorId);
  return cache.students.filter(s => s.id === me.studentId);
}
function visibleTutors() {
  if (isAdmin()) return cache.tutors;
  if (isTutor()) return cache.tutors.filter(t => t.id === me.tutorId);
  const myStudent = studentById(me.studentId);
  return cache.tutors.filter(t => myStudent && t.id === myStudent.tutorId);
}
const can = {
  manageTutors: () => isAdmin(),
  manageStudents: () => isAdmin(),
  assignTutor: () => isAdmin(),
  createSession: () => isAdmin() || isTutor() || isStudent(),
  editSession: (s) => isAdmin() || (isTutor() && s.tutorId === me.tutorId),
  deleteSession: (s) => isAdmin() || (isTutor() && s.tutorId === me.tutorId),
  toggleStatus: (s) => isAdmin() || (isTutor() && s.tutorId === me.tutorId),
  manageRoles: () => isAdmin(),
};

/* ============================================================
   NAV / ROUTER
   ============================================================ */
const VIEW_DEFS = {
  dashboard: { title: 'Dashboard', sub: 'Overview of your tuition centre', ico: '▦', roles: ['admin', 'tutor', 'student'] },
  schedule:  { title: 'Weekly Schedule', sub: 'Sessions across the week', ico: '▤', roles: ['admin', 'tutor', 'student'] },
  bookings:  { title: 'Bookings', sub: 'Manage tuition sessions', ico: '◷', roles: ['admin', 'tutor', 'student'] },
  students:  { title: 'Students', sub: 'Enrolled students & assignments', ico: '◍', roles: ['admin', 'tutor'] },
  tutors:    { title: 'Tutors', sub: 'Teaching team', ico: '✦', roles: ['admin', 'student'] },
  users:     { title: 'Users & Roles', sub: 'Manage access levels', ico: '⚙', roles: ['admin'] },
};
const RENDER = { dashboard: renderDashboard, schedule: renderSchedule, bookings: renderBookings, students: renderStudents, tutors: renderTutors, users: renderUsers };
const ACTION = { dashboard: 'newSession', schedule: 'newSession', bookings: 'newSession', students: 'newStudent', tutors: 'newTutor', users: null };

function buildNav() {
  const nav = $('#nav');
  nav.innerHTML = Object.entries(VIEW_DEFS)
    .filter(([, v]) => v.roles.includes(me.role))
    .map(([key, v]) => `<button class="nav-item ${key === current ? 'active' : ''}" data-view="${key}"><span class="nav-ico">${v.ico}</span> ${v.title === 'Weekly Schedule' ? 'Schedule' : v.title}</button>`)
    .join('');
  nav.querySelectorAll('.nav-item').forEach(b => b.onclick = () => go(b.dataset.view));
}

function renderUserChip() {
  const colors = { admin: 'var(--grad)', tutor: 'linear-gradient(135deg,var(--green),var(--green-soft))', student: 'linear-gradient(135deg,var(--blue),var(--blue-soft))' };
  $('#userChip').innerHTML = `
    <div class="avatar" style="background:${colors[me.role]}">${initials(me.name)}</div>
    <div class="user-chip-main">
      <div class="user-chip-name">${esc(me.name)}</div>
      <div class="user-chip-role">${me.role}</div>
    </div>`;
}

function go(view) {
  if (!VIEW_DEFS[view] || !VIEW_DEFS[view].roles.includes(me.role)) view = 'dashboard';
  current = view;
  const v = VIEW_DEFS[view];
  $('#viewTitle').textContent = v.title;
  $('#viewSub').textContent = v.sub;
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === view));

  const action = ACTION[view];
  const btn = $('#primaryAction');
  if (action && can.createSession() && (action !== 'newStudent' || can.manageStudents()) && (action !== 'newTutor' || can.manageTutors())) {
    const labels = { newSession: '+ New Session', newStudent: '+ New Student', newTutor: '+ New Tutor' };
    btn.hidden = false; btn.textContent = labels[action];
    btn.onclick = () => openForm(action);
  } else {
    btn.hidden = true;
  }
  rerender();
}

function rerender() {
  if (!me) return;
  $('#viewWrap').innerHTML = RENDER[current]();
  bindViewEvents();
}

/* ============================================================
   VIEWS
   ============================================================ */
function renderDashboard() {
  const sessions = visibleSessions();
  const confirmed = sessions.filter(s => s.status === 'confirmed').length;
  const pending = sessions.filter(s => s.status === 'pending').length;
  const upcoming = [...sessions].sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day) || a.time.localeCompare(b.time)).slice(0, 6);

  let statCards;
  if (isStudent()) {
    const myTutor = visibleTutors()[0];
    statCards = [
      stat('s-blue', '◷', sessions.length, 'My Sessions'),
      stat('s-green', '✓', confirmed, 'Confirmed'),
      stat('s-purple', '◷', pending, 'Pending'),
      stat('s-mix', '✦', myTutor ? 1 : 0, 'My Tutor'),
    ].join('');
  } else {
    statCards = [
      stat('s-blue', '◍', visibleStudents().length, isTutor() ? 'My Students' : 'Students'),
      stat('s-green', '✦', visibleTutors().length, isTutor() ? 'Me' : 'Tutors'),
      stat('s-purple', '◷', sessions.length, 'Sessions'),
      stat('s-mix', '✓', confirmed, 'Confirmed'),
    ].join('');
  }

  const sidePanel = isStudent() ? studentTutorPanel() : tutorLoadPanel();

  return `
    <div class="cards">${statCards}</div>
    <div class="grid-2">
      <div class="panel">
        <div class="panel-head"><h2>Upcoming Sessions</h2><span class="tag tag-amber">${pending} pending</span></div>
        <div class="list">${upcoming.length ? upcoming.map(sessionRow).join('') : emptyState('No sessions yet', can.createSession() ? 'Create your first booking' : 'Nothing scheduled')}</div>
      </div>
      ${sidePanel}
    </div>`;
}

function tutorLoadPanel() {
  const tutors = isTutor() ? visibleTutors() : cache.tutors;
  return `<div class="panel">
    <div class="panel-head"><h2>Tutor Load</h2></div>
    <div class="list">${tutors.map(t => {
      const count = cache.sessions.filter(s => s.tutorId === t.id).length;
      const stu = cache.students.filter(s => s.tutorId === t.id).length;
      return `<div class="row">
        <div class="avatar" style="background:${t.color}">${initials(t.name)}</div>
        <div class="row-main"><div class="row-title">${esc(t.name)}</div><div class="row-sub">${esc(t.subject)} · ${stu} student${stu === 1 ? '' : 's'}</div></div>
        <span class="tag tag-blue">${count} session${count === 1 ? '' : 's'}</span>
      </div>`;
    }).join('')}</div>
  </div>`;
}

function studentTutorPanel() {
  const t = visibleTutors()[0];
  return `<div class="panel">
    <div class="panel-head"><h2>My Tutor</h2></div>
    ${t ? `<div class="row">
        <div class="avatar" style="background:${t.color}">${initials(t.name)}</div>
        <div class="row-main"><div class="row-title">${esc(t.name)}</div><div class="row-sub">${esc(t.subject)} · ${esc(t.email)}</div></div>
        <span class="tag tag-purple">Your tutor</span>
      </div>` : emptyState('No tutor yet', 'An admin will assign you a tutor soon')}
  </div>`;
}

function stat(cls, ico, num, label) {
  return `<div class="stat"><div class="stat-ico ${cls}">${ico}</div><div class="stat-num">${num}</div><div class="stat-label">${label}</div></div>`;
}

function sessionRow(s) {
  const tutor = tutorById(s.tutorId), student = studentById(s.studentId);
  const statusTag = s.status === 'confirmed' ? 'tag-green' : 'tag-amber';
  return `<div class="row">
    <div class="avatar" style="background:${tutor ? tutor.color : '#888'}">${student ? initials(student.name) : '?'}</div>
    <div class="row-main">
      <div class="row-title">${student ? esc(student.name) : 'Unknown'} <span style="color:var(--ink-soft);font-weight:600">· ${esc(s.subject)}</span></div>
      <div class="row-sub">${s.day} ${s.time} · ${tutor ? esc(tutor.name) : 'Unassigned'}</div>
    </div>
    <span class="tag ${statusTag}">${esc(s.status)}</span>
  </div>`;
}

function renderSchedule() {
  const sessions = visibleSessions();
  let cells = '<div class="sched"><div></div>';
  DAYS.forEach(d => cells += `<div class="sched-head">${d}</div>`);
  TIMES.forEach(time => {
    cells += `<div class="sched-time">${time}</div>`;
    DAYS.forEach(day => {
      const slot = sessions.filter(s => s.day === day && s.time === time);
      cells += `<div class="sched-cell">${slot.map(s => {
        const tutor = tutorById(s.tutorId), student = studentById(s.studentId);
        return `<div class="sess" style="background:${tutor ? tutor.color : '#888'}" data-id="${s.id}" data-act="editSession">${student ? esc(student.name) : '?'}<small>${esc(s.subject)}</small></div>`;
      }).join('')}</div>`;
    });
  });
  cells += '</div>';
  const legendTutors = visibleTutors();
  return `<div class="panel">
    <div class="panel-head"><h2>This Week</h2>
      <div style="display:flex;gap:14px;flex-wrap:wrap">${legendTutors.map(t => `<span style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--ink-soft);font-weight:600"><span class="color-dot" style="background:${t.color}"></span>${esc(t.name.split(' ')[0])}</span>`).join('')}</div>
    </div>${cells}</div>`;
}

function renderBookings() {
  const sorted = [...visibleSessions()].sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day) || a.time.localeCompare(b.time));
  return `<div class="panel">
    <div class="toolbar"><div class="search"><input type="text" id="bookSearch" placeholder="Search by student, tutor or subject…" /></div></div>
    <div class="list" id="bookList">${sorted.length ? sorted.map(bookingRow).join('') : emptyState('No bookings', can.createSession() ? 'Click “New Session” to add one' : 'Nothing booked yet')}</div>
  </div>`;
}

function bookingRow(s) {
  const tutor = tutorById(s.tutorId), student = studentById(s.studentId);
  const statusTag = s.status === 'confirmed' ? 'tag-green' : 'tag-amber';
  const hay = `${student ? student.name : ''} ${tutor ? tutor.name : ''} ${s.subject}`.toLowerCase();
  const actions = [];
  if (can.toggleStatus(s)) actions.push(`<button class="icon-btn" data-id="${s.id}" data-act="toggleStatus" title="Toggle status">⇄</button>`);
  if (can.editSession(s)) actions.push(`<button class="icon-btn" data-id="${s.id}" data-act="editSession" title="Edit">✎</button>`);
  if (can.deleteSession(s)) actions.push(`<button class="icon-btn danger" data-id="${s.id}" data-act="delSession" title="Delete">✕</button>`);
  return `<div class="row" data-hay="${esc(hay)}">
    <div class="avatar" style="background:${tutor ? tutor.color : '#888'}">${student ? initials(student.name) : '?'}</div>
    <div class="row-main"><div class="row-title">${student ? esc(student.name) : 'Unknown'}</div><div class="row-sub">${esc(s.subject)} · ${tutor ? esc(tutor.name) : 'Unassigned'} · ${s.day} ${s.time}</div></div>
    <span class="tag ${statusTag}">${esc(s.status)}</span>
    <div class="row-actions">${actions.join('')}</div>
  </div>`;
}

function renderStudents() {
  const students = visibleStudents();
  return `<div class="panel"><div class="list">${students.length ? students.map(studentRow).join('') : emptyState('No students', can.manageStudents() ? 'Add your first student' : 'No students assigned to you')}</div></div>`;
}

function studentRow(st) {
  const tutor = tutorById(st.tutorId);
  const sessions = cache.sessions.filter(s => s.studentId === st.id).length;
  const actions = [];
  if (can.assignTutor()) actions.push(`<button class="icon-btn" data-id="${st.id}" data-act="assignTutor" title="Assign tutor">⚲</button>`);
  if (can.manageStudents()) actions.push(`<button class="icon-btn" data-id="${st.id}" data-act="editStudent" title="Edit">✎</button>`);
  if (can.manageStudents()) actions.push(`<button class="icon-btn danger" data-id="${st.id}" data-act="delStudent" title="Delete">✕</button>`);
  return `<div class="row">
    <div class="avatar" style="background:var(--grad)">${initials(st.name)}</div>
    <div class="row-main"><div class="row-title">${esc(st.name)} <span class="tag tag-gray">${esc(st.grade)}</span></div><div class="row-sub">${esc(st.email)} · ${sessions} session${sessions === 1 ? '' : 's'}</div></div>
    ${tutor ? `<span class="tag tag-purple" style="display:flex;align-items:center;gap:6px"><span class="color-dot" style="background:${tutor.color}"></span>${esc(tutor.name)}</span>` : `<span class="tag tag-gray">No tutor</span>`}
    <div class="row-actions">${actions.join('')}</div>
  </div>`;
}

function renderTutors() {
  const tutors = visibleTutors();
  return `<div class="panel"><div class="list">${tutors.length ? tutors.map(tutorRow).join('') : emptyState('No tutors', can.manageTutors() ? 'Add your first tutor' : 'No tutor assigned yet')}</div></div>`;
}

function tutorRow(t) {
  const students = cache.students.filter(s => s.tutorId === t.id).length;
  const sessions = cache.sessions.filter(s => s.tutorId === t.id).length;
  const actions = [];
  if (can.manageTutors()) actions.push(`<button class="icon-btn" data-id="${t.id}" data-act="editTutor" title="Edit">✎</button>`);
  if (can.manageTutors()) actions.push(`<button class="icon-btn danger" data-id="${t.id}" data-act="delTutor" title="Delete">✕</button>`);
  return `<div class="row">
    <div class="avatar" style="background:${t.color}">${initials(t.name)}</div>
    <div class="row-main"><div class="row-title">${esc(t.name)}</div><div class="row-sub">${esc(t.subject)} · ${esc(t.email)}</div></div>
    <span class="tag tag-blue">${students} student${students === 1 ? '' : 's'}</span>
    <span class="tag tag-green">${sessions} session${sessions === 1 ? '' : 's'}</span>
    <div class="row-actions">${actions.join('')}</div>
  </div>`;
}

function renderUsers() {
  const roleColors = { admin: 'tag-purple', tutor: 'tag-green', student: 'tag-blue' };
  return `<div class="panel"><div class="list">${cache.users.length ? cache.users.map(u => `
    <div class="row">
      <div class="avatar" style="background:var(--grad)">${initials(u.name)}</div>
      <div class="row-main"><div class="row-title">${esc(u.name)} ${u.uid === me.uid ? '<span class="tag tag-gray">you</span>' : ''}</div><div class="row-sub">${esc(u.email)}</div></div>
      <span class="tag ${roleColors[u.role] || 'tag-gray'}">${esc(u.role)}</span>
      <div class="row-actions">
        <button class="icon-btn" data-id="${u.uid}" data-act="changeRole" title="Change role" ${u.uid === me.uid ? 'disabled style="opacity:.4"' : ''}>⚙</button>
      </div>
    </div>`).join('') : emptyState('No users', 'Users appear here as they sign up')}</div></div>`;
}

function emptyState(title, sub) {
  return `<div class="empty"><div class="big">◎</div><div style="font-weight:700;color:var(--ink)">${title}</div><div>${sub}</div></div>`;
}

/* ============================================================
   EVENTS
   ============================================================ */
function bindViewEvents() {
  $('#viewWrap').querySelectorAll('[data-act]').forEach(el => el.addEventListener('click', () => handleAction(el.dataset.act, el.dataset.id)));
  const search = $('#bookSearch');
  if (search) search.addEventListener('input', () => {
    const q = search.value.toLowerCase().trim();
    $('#bookList').querySelectorAll('.row').forEach(r => { r.style.display = (r.dataset.hay || '').includes(q) ? '' : 'none'; });
  });
}

async function handleAction(act, rid) {
  try {
    switch (act) {
      case 'editSession': { const s = cache.sessions.find(x => x.id === rid); if (can.editSession(s)) openForm('newSession', rid); break; }
      case 'delSession': { const s = cache.sessions.find(x => x.id === rid); if (can.deleteSession(s)) { await deleteDoc(doc(db, 'sessions', rid)); toast('Session deleted'); } break; }
      case 'toggleStatus': { const s = cache.sessions.find(x => x.id === rid); if (can.toggleStatus(s)) { await updateDoc(doc(db, 'sessions', rid), { status: s.status === 'confirmed' ? 'pending' : 'confirmed' }); } break; }
      case 'editStudent': if (can.manageStudents()) openForm('newStudent', rid); break;
      case 'delStudent': if (can.manageStudents()) { await cascadeDeleteStudent(rid); toast('Student removed'); } break;
      case 'assignTutor': if (can.assignTutor()) openAssign(rid); break;
      case 'editTutor': if (can.manageTutors()) openForm('newTutor', rid); break;
      case 'delTutor': if (can.manageTutors()) { await cascadeDeleteTutor(rid); toast('Tutor removed'); } break;
      case 'changeRole': if (can.manageRoles()) openRoleModal(rid); break;
    }
  } catch (e) { console.error(e); toast('Action failed — check permissions'); }
}

async function cascadeDeleteStudent(rid) {
  const sess = cache.sessions.filter(s => s.studentId === rid);
  await Promise.all(sess.map(s => deleteDoc(doc(db, 'sessions', s.id))));
  await deleteDoc(doc(db, 'students', rid));
}
async function cascadeDeleteTutor(rid) {
  const sess = cache.sessions.filter(s => s.tutorId === rid);
  await Promise.all(sess.map(s => deleteDoc(doc(db, 'sessions', s.id))));
  const stu = cache.students.filter(s => s.tutorId === rid);
  await Promise.all(stu.map(s => updateDoc(doc(db, 'students', s.id), { tutorId: null })));
  await deleteDoc(doc(db, 'tutors', rid));
}

/* ============================================================
   MODAL FORMS
   ============================================================ */
const overlay = $('#modalOverlay'), modal = $('#modal');
function closeModal() { overlay.hidden = true; modal.innerHTML = ''; }
overlay.addEventListener('click', e => { if (e.target === overlay) closeModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
function showModal() { overlay.hidden = false; const c = $('#cancelBtn'); if (c) c.onclick = closeModal; }
function options(arr, sel, fmt) { return arr.map(x => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(fmt(x))}</option>`).join(''); }

function openForm(type, editId) {
  if (type === 'newSession') return sessionForm(editId);
  if (type === 'newStudent') return studentForm(editId);
  if (type === 'newTutor') return tutorForm(editId);
}

function sessionForm(editId) {
  // Students can only book with their own tutor & student record.
  const studentOpts = isStudent() ? cache.students.filter(s => s.id === me.studentId) : cache.students;
  let tutorOpts = isTutor() ? cache.tutors.filter(t => t.id === me.tutorId) : cache.tutors;
  if (isStudent()) { const st = studentById(me.studentId); tutorOpts = cache.tutors.filter(t => st && t.id === st.tutorId); }

  if (!studentOpts.length || !tutorOpts.length) { toast(isStudent() ? 'You need an assigned tutor first' : 'Add a student and tutor first'); return; }

  const s = editId ? cache.sessions.find(x => x.id === editId)
    : { studentId: studentOpts[0].id, tutorId: tutorOpts[0].id, subject: SUBJECTS[0], day: 'Mon', time: TIMES[0], status: isStudent() ? 'pending' : 'confirmed' };

  modal.innerHTML = `
    <h3>${editId ? 'Edit' : 'New'} Session</h3>
    <p class="modal-sub">${isStudent() ? 'Request a session with your tutor.' : 'Book a tuition session and assign a tutor.'}</p>
    <div class="field"><label>Student</label><select id="f_student" ${isStudent() ? 'disabled' : ''}>${options(studentOpts, s.studentId, x => `${x.name} (${x.grade})`)}</select></div>
    <div class="field"><label>Tutor</label><select id="f_tutor" ${isTutor() || isStudent() ? 'disabled' : ''}>${options(tutorOpts, s.tutorId, x => `${x.name} — ${x.subject}`)}</select></div>
    <div class="field"><label>Subject</label><select id="f_subject">${SUBJECTS.map(sub => `<option ${sub === s.subject ? 'selected' : ''}>${sub}</option>`).join('')}</select></div>
    <div class="field-row">
      <div class="field"><label>Day</label><select id="f_day">${DAYS.map(d => `<option ${d === s.day ? 'selected' : ''}>${d}</option>`).join('')}</select></div>
      <div class="field"><label>Time</label><select id="f_time">${TIMES.map(t => `<option ${t === s.time ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
    </div>
    ${isStudent() ? '' : `<div class="field"><label>Status</label><select id="f_status"><option ${s.status === 'confirmed' ? 'selected' : ''}>confirmed</option><option ${s.status === 'pending' ? 'selected' : ''}>pending</option></select></div>`}
    <div class="modal-actions"><button class="btn-ghost" id="cancelBtn">Cancel</button><button class="btn-primary" id="saveBtn">${editId ? 'Save' : 'Create'}</button></div>`;
  showModal();
  $('#saveBtn').onclick = async () => {
    const data = {
      studentId: isStudent() ? me.studentId : $('#f_student').value,
      tutorId: (isTutor() ? me.tutorId : (isStudent() ? (studentById(me.studentId)?.tutorId) : $('#f_tutor').value)),
      subject: $('#f_subject').value, day: $('#f_day').value, time: $('#f_time').value,
      status: isStudent() ? (editId ? s.status : 'pending') : $('#f_status').value,
    };
    try {
      if (editId) await updateDoc(doc(db, 'sessions', editId), data);
      else await addDoc(collection(db, 'sessions'), data);
      closeModal(); toast(editId ? 'Session updated' : (isStudent() ? 'Booking requested' : 'Session booked'));
    } catch (e) { console.error(e); toast('Save failed — check permissions'); }
  };
}

function studentForm(editId) {
  if (!can.manageStudents()) return;
  const st = editId ? cache.students.find(x => x.id === editId) : { name: '', grade: 'Year 10', email: '', tutorId: null };
  modal.innerHTML = `
    <h3>${editId ? 'Edit' : 'New'} Student</h3>
    <p class="modal-sub">Enrol a student into the centre.</p>
    <div class="field"><label>Full name</label><input type="text" id="f_name" value="${esc(st.name)}" placeholder="e.g. Maya Johnson" /></div>
    <div class="field-row">
      <div class="field"><label>Grade / Year</label><input type="text" id="f_grade" value="${esc(st.grade)}" placeholder="Year 10" /></div>
      <div class="field"><label>Email</label><input type="text" id="f_email" value="${esc(st.email)}" placeholder="name@mail.com" /></div>
    </div>
    <div class="field"><label>Assigned tutor</label><select id="f_tutor"><option value="">— None —</option>${options(cache.tutors, st.tutorId, x => `${x.name} — ${x.subject}`)}</select></div>
    <div class="modal-actions"><button class="btn-ghost" id="cancelBtn">Cancel</button><button class="btn-primary" id="saveBtn">${editId ? 'Save' : 'Add Student'}</button></div>`;
  showModal();
  $('#saveBtn').onclick = async () => {
    const name = $('#f_name').value.trim();
    if (!name) return toast('Name is required');
    const data = { name, grade: $('#f_grade').value.trim() || '—', email: $('#f_email').value.trim(), tutorId: $('#f_tutor').value || null };
    try {
      if (editId) await updateDoc(doc(db, 'students', editId), data);
      else await addDoc(collection(db, 'students'), data);
      closeModal(); toast(editId ? 'Student updated' : 'Student added');
    } catch (e) { console.error(e); toast('Save failed'); }
  };
}

function tutorForm(editId) {
  if (!can.manageTutors()) return;
  const t = editId ? cache.tutors.find(x => x.id === editId) : { name: '', subject: SUBJECTS[0], email: '', color: PALETTE[cache.tutors.length % PALETTE.length] };
  modal.innerHTML = `
    <h3>${editId ? 'Edit' : 'New'} Tutor</h3>
    <p class="modal-sub">Add a member to your teaching team.</p>
    <div class="field"><label>Full name</label><input type="text" id="f_name" value="${esc(t.name)}" placeholder="e.g. Dr. Alex Rivera" /></div>
    <div class="field-row">
      <div class="field"><label>Subject</label><select id="f_subject">${SUBJECTS.map(sub => `<option ${sub === t.subject ? 'selected' : ''}>${sub}</option>`).join('')}</select></div>
      <div class="field"><label>Email</label><input type="text" id="f_email" value="${esc(t.email)}" placeholder="name@brightpath.io" /></div>
    </div>
    <div class="field"><label>Colour tag</label><div style="display:flex;gap:10px" id="f_colors">${PALETTE.map(c => `<button type="button" class="color-pick" data-color="${c}" style="width:34px;height:34px;border-radius:10px;background:${c};border:3px solid ${c === t.color ? '#16203a' : 'transparent'}"></button>`).join('')}</div></div>
    <div class="modal-actions"><button class="btn-ghost" id="cancelBtn">Cancel</button><button class="btn-primary" id="saveBtn">${editId ? 'Save' : 'Add Tutor'}</button></div>`;
  showModal();
  let chosen = t.color;
  modal.querySelectorAll('.color-pick').forEach(b => b.onclick = () => { chosen = b.dataset.color; modal.querySelectorAll('.color-pick').forEach(x => x.style.border = '3px solid transparent'); b.style.border = '3px solid #16203a'; });
  $('#saveBtn').onclick = async () => {
    const name = $('#f_name').value.trim();
    if (!name) return toast('Name is required');
    const data = { name, subject: $('#f_subject').value, email: $('#f_email').value.trim(), color: chosen };
    try {
      if (editId) await updateDoc(doc(db, 'tutors', editId), data);
      else await addDoc(collection(db, 'tutors'), data);
      closeModal(); toast(editId ? 'Tutor updated' : 'Tutor added');
    } catch (e) { console.error(e); toast('Save failed'); }
  };
}

function openAssign(studentId) {
  const st = studentById(studentId);
  modal.innerHTML = `
    <h3>Assign Tutor</h3>
    <p class="modal-sub">Choose a tutor for <strong>${esc(st.name)}</strong>.</p>
    <div class="list">
      <div class="row" data-pick="" style="cursor:pointer"><div class="avatar" style="background:#9aa6c9">—</div><div class="row-main"><div class="row-title">No tutor</div><div class="row-sub">Unassign</div></div></div>
      ${cache.tutors.map(t => `<div class="row" data-pick="${t.id}" style="cursor:pointer;${t.id === st.tutorId ? 'border-color:var(--blue)' : ''}"><div class="avatar" style="background:${t.color}">${initials(t.name)}</div><div class="row-main"><div class="row-title">${esc(t.name)}</div><div class="row-sub">${esc(t.subject)}</div></div>${t.id === st.tutorId ? '<span class="tag tag-green">current</span>' : ''}</div>`).join('')}
    </div>
    <div class="modal-actions"><button class="btn-ghost" id="cancelBtn">Close</button></div>`;
  showModal();
  modal.querySelectorAll('[data-pick]').forEach(r => r.onclick = async () => {
    try { await updateDoc(doc(db, 'students', studentId), { tutorId: r.dataset.pick || null }); closeModal(); toast('Tutor assigned'); }
    catch (e) { console.error(e); toast('Update failed'); }
  });
}

function openRoleModal(uid) {
  const u = cache.users.find(x => x.uid === uid);
  if (!u) return;
  modal.innerHTML = `
    <h3>Change Role</h3>
    <p class="modal-sub">Set the access level for <strong>${esc(u.name)}</strong>.</p>
    <div class="field"><label>Role</label><select id="f_role">
      ${['admin', 'tutor', 'student'].map(r => `<option value="${r}" ${r === u.role ? 'selected' : ''}>${r}</option>`).join('')}
    </select></div>
    <p class="muted" style="margin-top:-4px">Note: changing to tutor/student does not auto-create a linked record. Use the Tutors/Students tabs to manage their data.</p>
    <div class="modal-actions"><button class="btn-ghost" id="cancelBtn">Cancel</button><button class="btn-primary" id="saveBtn">Save</button></div>`;
  showModal();
  $('#saveBtn').onclick = async () => {
    try { await updateDoc(doc(db, 'users', uid), { role: $('#f_role').value }); closeModal(); toast('Role updated'); }
    catch (e) { console.error(e); toast('Update failed'); }
  };
}

/* ---------- Boot ---------- */
setAuthMode('signin');
