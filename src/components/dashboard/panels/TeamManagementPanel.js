"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { Users, Shield, Clock, X, ChevronDown, Check, Activity, Mail, CheckSquare, Plus, AlertCircle, Key, CheckCircle, Link2, History } from "lucide-react";
import { useDashboard } from "../../../context/DashboardContext";
import { crmFetch } from "../../../lib/crmClient";
import { OPEN_TASK_STATUSES } from "@/lib/crm/taskModel";

// A task is open while it is still to do or in progress. Splitting on
// completedAt alone left CANCELLED tasks showing as outstanding work forever,
// because a cancelled task carries no completion time.
const isOpenTask = (task) =>
  OPEN_TASK_STATUSES.includes(task.status || (task.completedAt ? "done" : "todo"));

// Seats a real estate & hospitality enterprise actually staffs across verticals.
const ROLES = ["Admin", "Broker", "Listing Manager", "F&B / Venue Manager", "Hospitality GM", "Leasing Director", "Viewer"];

// Plain-language labels for crm_activity_log activity types.
const ACTIVITY_LABELS = {
  deal_initiated: "Opened a connection",
  status_change: "Moved a deal",
  note_added: "Added a private note",
  viewing_scheduled: "Scheduled a viewing",
  task_completed: "Completed a task",
};

// Gold-ring initials disc when a member has no real avatar photo — we never
// show a stock stranger's face for a real account (Honest Blank Rule).
function MemberAvatar({ member, size = "w-10 h-10", textSize = "text-sm" }) {
  if (member.avatar) {
    /* eslint-disable-next-line @next/next/no-img-element */
    return <img src={member.avatar} alt={member.name ? `${member.name} avatar` : "Team member avatar"} width={40} height={40} loading="lazy" decoding="async" className={`${size} rounded-full object-cover`} />;
  }
  const initials = (member.name || "?")
    .split(" ")
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <div className={`${size} rounded-full bg-gold-accent/10 border border-gold-accent/30 flex items-center justify-center shrink-0`}>
      <span className={`${textSize} font-mono text-gold-accent tracking-wider`}>{initials}</span>
    </div>
  );
}

export default function TeamManagementPanel({ currentUser = null, properties = [], pitches = [] }) {
  const { addToast } = useDashboard();
  const [teamList, setTeamList] = useState([]);

  // Real crm_tasks rows for the signed-in member (persisted; survives refresh,
  // completed rows become the task history). Invited sandbox members have no
  // account yet, so they honestly show nothing.
  const [memberTasks, setMemberTasks] = useState(null); // null = loading
  const [tasksError, setTasksError] = useState(null);
  const [memberActivity, setMemberActivity] = useState(null);
  const [activityError, setActivityError] = useState(null);

  const currentUserId = currentUser?.id;
  const loadMemberData = useCallback(async () => {
    if (!currentUserId) return;
    setTasksError(null);
    setActivityError(null);
    try {
      const data = await crmFetch("/api/crm/tasks", { mockUserId: currentUserId });
      setMemberTasks(data.tasks || []);
    } catch {
      setMemberTasks([]);
      setTasksError("Could not load delegated tasks.");
    }
    try {
      const data = await crmFetch("/api/crm/activity", { mockUserId: currentUserId });
      setMemberActivity(data.activities || data.activity || []);
    } catch {
      setMemberActivity([]);
      setActivityError("Could not load member activity.");
    }
  }, [currentUserId]);

  useEffect(() => { loadMemberData(); }, [loadMemberData]);
  
  // Mobile master–detail: below md the list and detail share one screen,
  // so tapping a member slides to the detail pane and a back button returns.
  const [showMobileDetail, setShowMobileDetail] = useState(false);

  // Modals / Overlays
  const [isInvitingMember, setIsInvitingMember] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("Viewer");

  // Load initial logical data
  useEffect(() => {
    const list = [];
    
    const defaultPermissions = [
      { id: "manage_listings", label: "Manage Listings", description: "Allow member to edit, add, or archive properties." },
      { id: "view_financials", label: "View Financials", description: "Allow access to gross yields and revenue projections." },
      { id: "manage_finance", label: "Manage Financial Operations", description: "Full control over billing, invoicing, and payouts." },
      { id: "manage_projects", label: "Manage Project Tracker", description: "Allow member to post updates and edit development milestones." },
      { id: "delegate_units", label: "Delegate Units", description: "Allow member to re-assign master units to operators." },
      { id: "invite_members", label: "Invite Members", description: "Allow member to invite new users to the Enterprise OS." },
      { id: "publish_airtable", label: "Publish to Master", description: "Allow direct publishing and sync to the public Airtable directory." },
      { id: "export_data", label: "Export Portfolio Data", description: "Allow downloading of raw CRM and property data CSVs." },
      { id: "bypass_ai_queue", label: "Priority Ingestion Queue", description: "Bypass standard queue for instant dossier processing." },
    ];

    // The real signed-in super-admin is the only member until invites go out.
    // Honest Blank Rule: no seeded teammates, no invented activity or tasks.
    if (currentUser) {
      list.push({
        id: "current_user",
        name: currentUser.user_metadata?.full_name || currentUser.email || "You",
        email: currentUser.email || "",
        role: "Admin",
        avatar: currentUser.user_metadata?.avatar_url || null,
        lastActive: "Just now",
        activities: [],
        tasks: [],
        permissions: defaultPermissions.map(p => ({ ...p, granted: true }))
      });
    }

    // Set state
    setTeamList(list);
  }, [currentUser, properties]);

  const [activeMemberId, setActiveMemberId] = useState("current_user");
  const [editingRoleId, setEditingRoleId] = useState(null);
  const [activeTab, setActiveTab] = useState("permissions"); // "activity" | "tasks" | "permissions"
  
  // Task assignment state
  const [isAssigningTask, setIsAssigningTask] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskDue, setNewTaskDue] = useState("");
  const [isSavingTask, setIsSavingTask] = useState(false);
  const [showTaskHistory, setShowTaskHistory] = useState(false);

  const activeMember = teamList.find(m => m.id === activeMemberId) || teamList[0];

  // Persisted through the same crm_tasks engine brokers use — refresh-proof,
  // and completed rows automatically become the member's task history.
  const handleAssignTask = async (e) => {
    e.preventDefault();
    if (!newTaskTitle.trim() || isSavingTask) return;
    if (activeMemberId !== "current_user") {
      addToast("That seat isn't activated yet. Tasks can be delegated once they join.", "!");
      return;
    }
    setIsSavingTask(true);
    try {
      const body = {
        title: newTaskTitle.trim(),
        dueAt: newTaskDue ? new Date(`${newTaskDue}T09:00:00`).toISOString() : null,
      };
      const data = await crmFetch("/api/crm/tasks", { method: "POST", mockUserId: currentUser?.id, body });
      setMemberTasks((prev) => [data.task, ...(prev || [])]);
      addToast(`Delegated "${newTaskTitle.trim()}"`, "✓");
      setIsAssigningTask(false);
      setNewTaskTitle("");
      setNewTaskDue("");
    } catch (err) {
      console.error("Failed to delegate task:", err);
      addToast("Couldn't save the task. Try again.", "!");
    } finally {
      setIsSavingTask(false);
    }
  };

  const handleMarkTaskDone = async (taskId) => {
    try {
      const data = await crmFetch(`/api/crm/tasks/${taskId}`, {
        method: "PATCH",
        mockUserId: currentUser?.id,
        body: { completed: true },
      });
      setMemberTasks((prev) => (prev || []).map((t) => (t.id === taskId ? data.task : t)));
      addToast("Task marked as Done", "✓");
    } catch (err) {
      console.error("Failed to complete task:", err);
      addToast("Couldn't update the task.", "!");
    }
  };

  const togglePermission = (memberId, permissionId) => {
    setTeamList(prev => prev.map(m => {
      if (m.id !== memberId) return m;
      return {
        ...m,
        permissions: m.permissions.map(p => p.id === permissionId ? { ...p, granted: !p.granted } : p)
      };
    }));
    addToast("Preview: permission toggle applies to this session only.", "!");
  };

  const handleInviteSubmit = (e) => {
    e.preventDefault();
    if (!inviteEmail) return;

    const newMember = {
      id: `user_${Date.now()}`,
      name: inviteEmail.split("@")[0],
      email: inviteEmail,
      role: inviteRole,
      avatar: null,
      lastActive: "Preview seat (local session)",
      activities: [],
      tasks: [],
      permissions: teamList[0]?.permissions.map(p => ({ ...p, granted: false })) || []
    };

    setTeamList(prev => [...prev, newMember]);
    setActiveMemberId(newMember.id);
    setIsInvitingMember(false);
    setInviteEmail("");
    addToast(`Preview: added ${inviteEmail} as ${inviteRole} for this session.`, "!");
  };

  const handleRoleChange = (memberId, newRole) => {
    setTeamList(prev => prev.map(m => m.id === memberId ? { ...m, role: newRole } : m));
    setEditingRoleId(null);
    addToast(`Preview: role set to ${newRole} for this session.`, "!");
  };

  return (
    <div className="flex flex-col md:flex-row h-[calc(100dvh-140px)] animate-in fade-in slide-in-from-bottom-4 duration-200 fill-mode-both">
      <div className="w-full flex rounded-2xl bg-surface/30 backdrop-blur-xl border border-surface-variant overflow-hidden shadow-2xl relative group">
        <div className="absolute inset-0 bg-gradient-to-br from-gold-accent/5 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none" />
        
        {/* Invite Member Modal Overlay */}
        {isInvitingMember && (
          <div className="fixed inset-0 z-[1100] flex items-center justify-center backdrop-blur-sm p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] animate-in fade-in" style={{ background: "var(--modal-scrim)" }}>
            <div className="bg-surface border border-gold-accent/30 rounded-xl p-6 w-full max-w-md shadow-2xl">
              <div className="flex justify-between items-center mb-4">
                <h3 className="text-lg font-medium text-on-surface">Invite New Member</h3>
                <button
                  type="button"
                  aria-label="Cancel inviting a team member"
                  onClick={() => setIsInvitingMember(false)}
                  className="min-h-11 min-w-11 inline-flex items-center justify-center text-text-secondary hover:text-on-surface transition"
                >
                  <X size={18} />
                </button>
              </div>
              <form onSubmit={handleInviteSubmit} className="flex flex-col gap-4">
                <div>
                  <label className="text-xs text-text-secondary mb-1 block">Email Address</label>
                  <input 
                    type="email" 
                    required
                    value={inviteEmail}
                    onChange={e => setInviteEmail(e.target.value)}
                    placeholder="colleague@company.com" 
                    className="w-full min-h-11 bg-background border border-surface-variant rounded-lg px-3 py-2 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                  />
                </div>
                <div>
                  <label className="text-xs text-text-secondary mb-1 block">Role</label>
                  <select 
                    value={inviteRole}
                    onChange={e => setInviteRole(e.target.value)}
                    className="w-full min-h-11 bg-background border border-surface-variant rounded-lg px-3 py-2 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                  >
                    {ROLES.map(r => <option key={r} value={r}>{r}</option>)}
                  </select>
                </div>
                <p className="text-xs text-text-secondary leading-relaxed">
                  Preview mode: seat invites stay local to this session and do not send emails until organization seats launch.
                </p>
                <button type="submit" className="w-full min-h-11 py-2 mt-2 bg-[var(--accent-fill)] text-[var(--on-accent)] font-medium text-sm rounded hover:bg-[var(--accent-fill-hover)] transition">
                  Add Preview Seat
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Content */}
        <div className="flex-1 flex overflow-hidden relative z-10">
          
          {/* Members List (Left Side) */}
          <div className={`w-full md:w-1/3 border-r border-surface-variant flex-col ${showMobileDetail ? "hidden md:flex" : "flex"}`}>
            <div className="p-4 border-b border-surface-variant space-y-2">
              <button
                type="button"
                onClick={() => setIsInvitingMember(true)}
                className="w-full min-h-11 py-2 bg-[var(--accent-fill)] text-[var(--on-accent)] font-medium text-sm rounded hover:bg-[var(--accent-fill-hover)] transition flex items-center justify-center gap-2">
                <Users size={16} /> Preview Seat Invite
              </button>
              <p className="text-[12px] text-text-secondary leading-snug">
                Team invites, role edits, and access toggles are local session previews.
              </p>
            </div>
            <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-2">
              {teamList.map(member => (
                <button type="button"
                  key={member.id}
                  onClick={() => { setActiveMemberId(member.id); setEditingRoleId(null); setShowMobileDetail(true); }}
                  className={`p-3 rounded-lg cursor-pointer transition flex items-center gap-3 border text-left block w-full ${
                    activeMemberId === member.id 
                      ? 'bg-surface-variant/70 border-gold-accent/40' 
                      : 'bg-transparent border-transparent hover:bg-surface-variant/40'
                  }`}
                >
                  <MemberAvatar member={member} />
                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between items-center mb-0.5">
                      <div className="text-sm text-on-surface font-medium truncate">{member.name}</div>
                      {/* Live load indicators — open tasks + active chatboxes */}
                      {member.id === 'current_user' && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {(memberTasks || []).filter((t) => isOpenTask(t)).length > 0 && (
                            <div className="text-[12px] font-mono bg-gold-accent/20 text-gold-accent px-1.5 py-0.5 rounded">
                              {(memberTasks || []).filter((t) => isOpenTask(t)).length} Tasks
                            </div>
                          )}
                          {pitches.filter((p) => p.status === 'pending' || p.status === 'accepted').length > 0 && (
                            <div className="text-[12px] font-mono bg-gold-accent/15 text-gold-accent border border-gold-accent/30 px-1.5 py-0.5 rounded flex items-center gap-1">
                              <Link2 size={9} />
                              {pitches.filter((p) => p.status === 'pending' || p.status === 'accepted').length}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="text-[12px] text-text-secondary uppercase tracking-widest">{member.role}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Member Details & Tabs (Right Side) */}
          <div className={`w-full md:w-2/3 min-w-0 overflow-hidden flex-col bg-surface/50 border-l border-surface-variant ${showMobileDetail ? "flex" : "hidden md:flex"}`}>
            {activeMember ? (
              <>
                <div className="p-6 border-b border-surface-variant flex flex-col items-center text-center relative">
                  <button
                    type="button"
                    onClick={() => setShowMobileDetail(false)}
                    className="md:hidden absolute left-4 top-4 flex items-center gap-1 text-[12px] font-mono uppercase tracking-widest text-gold-accent min-h-11 px-2"
                  >
                    ← Team
                  </button>
                  <div className="mb-4"><MemberAvatar member={activeMember} size="w-20 h-20" textSize="text-xl" /></div>
                  <h3 className="text-lg text-on-surface font-medium">{activeMember.name}</h3>
                  <div className="flex items-center gap-1 text-xs text-text-secondary mt-1 mb-4">
                    <Mail size={12} /> {activeMember.email}
                  </div>
                  
                  {/* Role Editor */}
                  <div className="w-full relative">
                    <div className="text-[12px] uppercase tracking-widest text-text-secondary mb-1 text-left">Assigned Role</div>
                    {editingRoleId === activeMember.id ? (
                      <div className="bg-surface border border-gold-accent/50 rounded overflow-hidden">
                        {ROLES.map(role => (
                          <button type="button"
                            key={role}
                            onClick={() => handleRoleChange(activeMember.id, role)}
                            className="w-full min-h-11 px-3 py-2 text-xs text-text-secondary hover:bg-gold-accent/10 hover:text-gold-accent cursor-pointer flex items-center justify-between text-left"
                          >
                            {role}
                            {activeMember.role === role && <Check size={14} className="text-gold-accent" />}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <button type="button"
                        onClick={() => setEditingRoleId(activeMember.id)}
                        className="w-full min-h-11 px-3 py-2 bg-surface-alt border border-surface-variant rounded text-sm text-on-surface flex items-center justify-between cursor-pointer hover:border-gold-accent/40 transition text-left"
                      >
                        <div className="flex items-center gap-2">
                          <Shield size={14} className="text-gold-accent" />
                          {activeMember.role}
                        </div>
                        <ChevronDown size={14} className="text-text-secondary" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Sub-Navigation Tabs */}
                <div className="grid grid-cols-2 md:flex md:items-center gap-1 border-b border-surface-variant px-2">
                  <button 
                    type="button"
                    onClick={() => setActiveTab('permissions')}
                    className={`min-h-11 md:flex-1 px-2.5 md:px-3 py-2.5 md:py-3 whitespace-nowrap text-[12px] font-medium tracking-wide uppercase transition flex items-center justify-center gap-1.5 ${
                      activeTab === 'permissions' ? 'text-gold-accent border-b-2 border-gold-accent' : 'text-text-secondary hover:text-on-surface border-b-2 border-transparent'
                    }`}
                  >
                    <Key size={14} className="shrink-0" /> Permissions
                  </button>
                  <button 
                    type="button"
                    onClick={() => setActiveTab('tasks')}
                    className={`min-h-11 md:flex-1 px-2.5 md:px-3 py-2.5 md:py-3 whitespace-nowrap text-[12px] font-medium tracking-wide uppercase transition flex items-center justify-center gap-1.5 ${
                      activeTab === 'tasks' ? 'text-gold-accent border-b-2 border-gold-accent' : 'text-text-secondary hover:text-on-surface border-b-2 border-transparent'
                    }`}
                  >
                    <CheckSquare size={14} className="shrink-0" /> Alignment
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('activity')}
                    className={`min-h-11 md:flex-1 px-2.5 md:px-3 py-2.5 md:py-3 whitespace-nowrap text-[12px] font-medium tracking-wide uppercase transition flex items-center justify-center gap-1.5 ${
                      activeTab === 'activity' ? 'text-gold-accent border-b-2 border-gold-accent' : 'text-text-secondary hover:text-on-surface border-b-2 border-transparent'
                    }`}
                  >
                    <Activity size={14} className="shrink-0" /> Activity Log
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('connections')}
                    className={`min-h-11 md:flex-1 px-2.5 md:px-3 py-2.5 md:py-3 whitespace-nowrap text-[12px] font-medium tracking-wide uppercase transition flex items-center justify-center gap-1.5 ${
                      activeTab === 'connections' ? 'text-gold-accent border-b-2 border-gold-accent' : 'text-text-secondary hover:text-on-surface border-b-2 border-transparent'
                    }`}
                  >
                    <Link2 size={14} className="shrink-0" /> Connections
                  </button>
                </div>
                
                {/* Content Area */}
                <div className="flex-1 overflow-y-auto custom-scrollbar p-6 bg-background/30">
                  
                  {activeTab === 'permissions' && (
                    <div className="flex flex-col h-full animate-in fade-in duration-300">
                      <div className="flex justify-between items-center mb-4">
                        <div className="text-xs text-text-secondary uppercase tracking-widest">Access Control</div>
                      </div>
                      
                      <div className="space-y-3 flex-1">
                        {activeMember.permissions?.map(perm => {
                          const isGranted = perm.granted;
                          
                          return (
                            <button type="button"
                              key={perm.id} 
                              className={`w-full p-4 rounded-lg border transition duration-300 flex items-center justify-between gap-4 cursor-pointer hover:border-gold-accent/40 text-left ${
                                isGranted 
                                  ? 'bg-gold-accent/5 border-gold-accent/20' 
                                  : 'bg-surface-alt border-surface-variant'
                              }`}
                              onClick={() => togglePermission(activeMember.id, perm.id)}
                            >
                              <div className="flex-1 min-w-0">
                                <div className={`text-sm font-medium mb-1 transition ${isGranted ? 'text-gold-accent' : 'text-on-surface'}`}>
                                  {perm.label}
                                </div>
                                <div className="text-[12px] text-text-secondary leading-relaxed">
                                  {perm.description}
                                </div>
                              </div>
                              
                              {/* Toggle Switch */}
                              <div className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition duration-300 ease-in-out focus:outline-none ${isGranted ? 'bg-gold-accent' : 'bg-surface-variant'}`}>
                                <span aria-hidden="true" className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-300 ease-in-out ${isGranted ? 'translate-x-2' : '-translate-x-2'}`} />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {activeTab === 'activity' && (
                    <div className="space-y-4 animate-in fade-in duration-300">
                      {activeMemberId !== 'current_user' ? (
                        <div className="text-xs text-text-secondary italic text-center py-8">
                          This seat hasn&apos;t been activated yet. Activity appears once they join and start working.
                        </div>
                      ) : activityError ? (
                        <div role="alert" className="text-center py-8 space-y-3">
                          <p className="text-xs text-error">{activityError}</p>
                          <button
                            type="button"
                            onClick={loadMemberData}
                            className="min-h-11 px-4 py-2 rounded border border-gold-accent/40 text-gold-accent text-xs font-mono uppercase tracking-wider hover:bg-gold-accent/10 transition"
                          >
                            Retry
                          </button>
                        </div>
                      ) : memberActivity === null ? (
                        <div className="text-xs text-text-secondary italic text-center py-8">Loading activity…</div>
                      ) : memberActivity.length === 0 ? (
                        <div className="text-xs text-text-secondary italic text-center py-8">
                          No recorded activity yet. Deal moves, notes, and viewings will build this timeline automatically.
                        </div>
                      ) : (
                        memberActivity.slice(0, 30).map((act) => (
                          <div key={act.id} className="relative pl-4 border-l border-surface-variant pb-4 last:pb-0">
                            <div className="absolute w-2 h-2 rounded-full bg-gold-accent -left-[4.5px] top-1.5 ring-4 ring-surface"></div>
                            <div className="text-xs text-text-secondary">
                              <span className="font-medium text-on-surface">{ACTIVITY_LABELS[act.activityType] || act.activityType}</span>
                              {act.propertyTitle ? ` · ${act.propertyTitle}` : ""}
                            </div>
                            <div className="flex items-center gap-1 text-[12px] text-text-muted mt-1 uppercase tracking-widest">
                              <Clock size={10} /> {act.createdAt ? new Date(act.createdAt).toLocaleString() : ""}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {activeTab === 'connections' && (
                    <div className="space-y-3 animate-in fade-in duration-300">
                      <div className="text-xs text-text-secondary uppercase tracking-widest mb-1">Connection History</div>
                      <p className="text-[12px] text-text-secondary leading-relaxed mb-3">
                        Everyone this member is talking to through ScoutIt Connects. Names stay sealed until both sides reveal themselves inside the chatbox.
                      </p>
                      {activeMemberId !== 'current_user' ? (
                        <div className="text-xs text-text-secondary italic text-center py-8">
                          This seat hasn&apos;t been activated yet. Connections appear once they join.
                        </div>
                      ) : pitches.length === 0 ? (
                        <div className="text-xs text-text-secondary italic text-center py-8">
                          No connections on record yet. When a buyer or broker spends a Connect on your portfolio, it shows here.
                        </div>
                      ) : (
                        pitches.map((p) => {
                          const revealed = p.status === 'accepted';
                          return (
                            <div key={p.id} className="p-3 bg-surface-alt border border-surface-variant rounded-lg flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="text-sm text-on-surface font-medium truncate">
                                  {revealed ? p.brokerName : 'Sealed connection'}
                                </div>
                                <div className="text-[12px] text-text-secondary truncate mt-0.5">{p.title}</div>
                                {!revealed && p.status === 'pending' && (
                                  <div className="text-[12px] font-mono uppercase tracking-widest text-gold-accent mt-1.5 flex items-center gap-1.5">
                                    <span className="w-1.5 h-1.5 rounded-full bg-gold-accent" />
                                    Active temporary chatbox
                                  </div>
                                )}
                              </div>
                              <div className="text-right shrink-0 flex flex-col items-end gap-1">
                                <div className="flex items-center gap-3 flex-wrap justify-end">
                                  <span className={`text-[12px] font-mono uppercase tracking-widest ${p.status === 'accepted' ? 'text-success' : p.status === 'rejected' ? 'text-error' : 'text-gold-accent'}`}>
                                    {p.statusText}
                                  </span>
                                  <Link
                                    href={`/dashboard/inbox?dealId=${p.id}`}
                                    className="min-h-11 inline-flex items-center text-[12px] font-mono uppercase tracking-widest text-gold-accent hover:underline"
                                  >
                                    Open Thread
                                  </Link>
                                </div>
                                <div className="text-[12px] text-text-secondary">{p.timeRemaining}</div>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}

                  {activeTab === 'tasks' && (
                    <div className="flex flex-col h-full animate-in fade-in duration-300">
                      <div className="flex justify-between items-center mb-4">
                        <div className="text-xs text-text-secondary uppercase tracking-widest">Delegated Tasks</div>
                        <button
                          type="button"
                          onClick={() => setIsAssigningTask(!isAssigningTask)}
                          className={`min-h-11 text-[12px] uppercase font-bold tracking-wider px-2 py-1 rounded flex items-center gap-1 transition ${isAssigningTask ? 'bg-surface-variant text-on-surface' : 'bg-gold-accent/10 text-gold-accent hover:bg-gold-accent/20 border border-gold-accent/20 shadow-[0_0_10px_rgba(var(--accent-rgb),0.1)]'}`}
                        >
                          {isAssigningTask ? <X size={12} /> : <Plus size={12} />} 
                          {isAssigningTask ? 'Cancel' : 'Assign Task'}
                        </button>
                      </div>

                      {isAssigningTask && (
                        <form onSubmit={handleAssignTask} className="mb-4 bg-surface-alt border border-gold-accent/30 p-4 rounded-xl flex flex-col gap-3 animate-in fade-in slide-in-from-top-2">
                          <div>
                            <label className="text-[12px] text-text-secondary uppercase tracking-widest mb-1 block">Task Name</label>
                            <input
                              type="text"
                              required
                              value={newTaskTitle}
                              onChange={(e) => setNewTaskTitle(e.target.value)}
                              placeholder="e.g., Audit building Q3 compliance..."
                              className="w-full min-h-11 bg-surface border border-surface-variant rounded-lg px-3 py-2 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition"
                            />
                          </div>
                          <div>
                            <label className="text-[12px] text-text-secondary uppercase tracking-widest mb-1 block">Due Date</label>
                            <input
                              type="date"
                              value={newTaskDue}
                              onChange={(e) => setNewTaskDue(e.target.value)}
                              className="w-full min-h-11 bg-surface border border-surface-variant rounded-lg px-3 py-2 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent transition [color-scheme:dark]"
                            />
                          </div>
                          <button type="submit" disabled={isSavingTask} className="w-full min-h-11 mt-2 bg-[var(--accent-fill)] hover:bg-[var(--accent-fill-hover)] disabled:opacity-50 text-[var(--on-accent)] font-medium py-2 rounded-lg text-sm transition">
                            {isSavingTask ? "Saving…" : `Delegate to ${activeMember.name.split(' ')[0]}`}
                          </button>
                        </form>
                      )}

                      {activeMemberId !== 'current_user' ? (
                        <div className="text-xs text-text-secondary italic text-center py-8">
                          This seat hasn&apos;t been activated yet. Delegate tasks once they join.
                        </div>
                      ) : tasksError ? (
                        <div role="alert" className="text-center py-8 space-y-3">
                          <p className="text-xs text-error">{tasksError}</p>
                          <button
                            type="button"
                            onClick={loadMemberData}
                            className="min-h-11 px-4 py-2 rounded border border-gold-accent/40 text-gold-accent text-xs font-mono uppercase tracking-wider hover:bg-gold-accent/10 transition"
                          >
                            Retry
                          </button>
                        </div>
                      ) : memberTasks === null ? (
                        <div className="text-xs text-text-secondary italic text-center py-8">Loading tasks…</div>
                      ) : (
                        <>
                          {/* Open tasks — persisted crm_tasks rows */}
                          <div className="space-y-2">
                            {memberTasks.filter((t) => isOpenTask(t)).map((task) => {
                              const overdue = task.dueAt && new Date(task.dueAt) < new Date();
                              return (
                                <div key={task.id} className="group p-3 bg-surface-alt border border-surface-variant rounded-lg hover:bg-surface-variant/50 hover:border-gold-accent/30 transition flex flex-col gap-2 relative overflow-hidden">
                                  <div className="flex justify-between items-start gap-4">
                                    <div className="text-sm font-medium text-on-surface">
                                      {task.title}
                                      {task.dealTitle && <span className="text-text-secondary text-xs font-normal ml-2">· {task.dealTitle}</span>}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => handleMarkTaskDone(task.id)}
                                      className="min-h-11 min-w-11 inline-flex items-center justify-center -m-2 text-text-secondary hover:text-success transition shrink-0"
                                      title="Mark as Done"
                                      aria-label="Mark task as done"
                                    >
                                      <CheckCircle size={14} />
                                    </button>
                                  </div>
                                  <div className={`flex items-center gap-1 text-[12px] uppercase tracking-widest ${overdue ? 'text-error' : 'text-text-secondary'}`}>
                                    <AlertCircle size={10} />
                                    {task.dueAt ? `Due ${new Date(task.dueAt).toLocaleDateString()}${overdue ? ' (overdue)' : ''}` : 'No due date'}
                                  </div>
                                </div>
                              );
                            })}
                            {memberTasks.filter((t) => isOpenTask(t)).length === 0 && (
                              <div className="text-xs text-text-secondary italic text-center py-6">No open tasks. Everything&apos;s done.</div>
                            )}
                          </div>

                          {/* Task history — completed crm_tasks rows */}
                          {memberTasks.filter((t) => !isOpenTask(t)).length > 0 && (
                            <div className="mt-6">
                              <button
                                type="button"
                                onClick={() => setShowTaskHistory((s) => !s)}
                                className="min-h-11 inline-flex items-center gap-2 text-[12px] uppercase font-bold tracking-wider text-text-secondary hover:text-on-surface transition"
                              >
                                <History size={12} />
                                Task History ({memberTasks.filter((t) => !isOpenTask(t)).length})
                                <ChevronDown size={12} className={`transition-transform ${showTaskHistory ? 'rotate-180' : ''}`} />
                              </button>
                              {showTaskHistory && (
                                <div className="space-y-1.5 mt-3 animate-in fade-in">
                                  {memberTasks
                                    .filter((t) => !isOpenTask(t))
                                    .sort((a, b) => (b.completedAt ? new Date(b.completedAt).getTime() : 0) - (a.completedAt ? new Date(a.completedAt).getTime() : 0))
                                    .map((task) => (
                                      <div key={task.id} className="p-2.5 bg-surface-alt border border-surface-variant rounded-lg flex items-center justify-between gap-3">
                                        <div className="text-xs text-text-secondary line-through truncate">{task.title}</div>
                                        <div className="text-[12px] text-text-secondary font-mono shrink-0">
                                          {task.completedAt ? new Date(task.completedAt).toLocaleDateString() : "Completed"}
                                        </div>
                                      </div>
                                    ))}
                                </div>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-text-secondary text-sm">
                Select a member
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
