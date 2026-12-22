import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  ApiError,
  addTeamMember,
  createProject,
  createTeam,
  getTeamDetail,
  listTeams,
  removeTeamMember,
  updateTeamMemberRole
} from "../../services/api/client";
import type {
  Project,
  TeamDetail,
  TeamMember,
  TeamRole,
  TeamSummary
} from "../../services/api/client";

interface TeamProjectsPanelProps {
  projects: Project[];
  currentUserId: string;
  onProjectsChanged: () => Promise<void>;
  onSessionExpired: () => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function roleLabel(role: "admin" | "membre"): string {
  return role === "admin" ? "Administrateur" : "Membre";
}

export function TeamProjectsPanel({
  projects,
  currentUserId,
  onProjectsChanged,
  onSessionExpired
}: TeamProjectsPanelProps) {
  const [teams, setTeams] = useState<TeamSummary[]>([]);
  const [teamsLoading, setTeamsLoading] = useState(true);
  const [selectedTeamId, setSelectedTeamId] = useState("");
  const [teamDetail, setTeamDetail] = useState<TeamDetail | null>(null);
  const [teamLoading, setTeamLoading] = useState(false);

  const [newTeamName, setNewTeamName] = useState("");
  const [teamBusy, setTeamBusy] = useState(false);

  const [memberEmail, setMemberEmail] = useState("");
  const [memberBusy, setMemberBusy] = useState(false);
  const [memberActionBusy, setMemberActionBusy] = useState<string | null>(null);

  const [newProjectName, setNewProjectName] = useState("");
  const [projectBusy, setProjectBusy] = useState(false);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function clearStatus() {
    setError("");
    setNotice("");
  }

  function handleApiError(caught: unknown, fallback: string) {
    if (caught instanceof ApiError && caught.status === 401) {
      onSessionExpired();
      return;
    }

    setNotice("");
    setError(caught instanceof ApiError ? caught.message : fallback);
  }

  useEffect(() => {
    let cancelled = false;
    setTeamsLoading(true);

    listTeams()
      .then((result) => {
        if (cancelled) {
          return;
        }

        setTeams(result.teams);
        setSelectedTeamId((current) =>
          current && result.teams.some((team) => team.id === current)
            ? current
            : (result.teams[0]?.id ?? "")
        );
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          handleApiError(caught, "Impossible de charger vos équipes.");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setTeamsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedTeamId) {
      setTeamDetail(null);
      return;
    }

    let cancelled = false;
    setTeamLoading(true);

    getTeamDetail(selectedTeamId)
      .then((result) => {
        if (!cancelled) {
          setTeamDetail(result.team);
        }
      })
      .catch((caught: unknown) => {
        if (cancelled) {
          return;
        }

        setTeamDetail(null);

        if (caught instanceof ApiError && caught.status === 401) {
          onSessionExpired();
        } else {
          setNotice("");
          setError(caught instanceof ApiError ? caught.message : "Impossible de charger l'équipe.");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setTeamLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTeamId]);

  function selectTeam(teamId: string) {
    clearStatus();
    setSelectedTeamId(teamId);
  }

  async function handleCreateTeam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (teamBusy) {
      return;
    }

    const name = newTeamName.trim();

    if (name.length < 2) {
      setNotice("");
      setError("Le nom de l'équipe doit contenir au moins 2 caractères.");
      return;
    }

    clearStatus();
    setTeamBusy(true);

    try {
      const created = await createTeam(name);
      const result = await listTeams();
      setTeams(result.teams);
      setSelectedTeamId(created.team.id);
      setNewTeamName("");
      setNotice("Équipe créée. Vous en êtes administrateur.");
    } catch (caught) {
      handleApiError(caught, "Impossible de créer l'équipe.");
    } finally {
      setTeamBusy(false);
    }
  }

  async function handleAddMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (memberBusy || !teamDetail) {
      return;
    }

    const email = memberEmail.trim().toLowerCase();

    if (!EMAIL_PATTERN.test(email)) {
      setNotice("");
      setError("Saisissez une adresse email valide.");
      return;
    }

    clearStatus();
    setMemberBusy(true);

    try {
      await addTeamMember(teamDetail.id, email);
      const detail = await getTeamDetail(teamDetail.id);
      setTeamDetail(detail.team);
      setMemberEmail("");
      setNotice("Membre ajouté à l'équipe.");
    } catch (caught) {
      handleApiError(caught, "Impossible d'ajouter ce membre.");
    } finally {
      setMemberBusy(false);
    }
  }

  async function handleRoleChange(member: TeamMember, role: TeamRole) {
    if (!teamDetail || memberActionBusy || member.role === role) {
      return;
    }

    clearStatus();
    setMemberActionBusy(member.userId);

    try {
      const result = await updateTeamMemberRole(teamDetail.id, member.userId, role);
      const [teamResult, detailResult] = await Promise.all([
        listTeams(),
        getTeamDetail(teamDetail.id)
      ]);
      const roleName = result.member.role === "admin" ? "administrateur" : "membre";

      setTeams(teamResult.teams);
      setTeamDetail(detailResult.team);
      setNotice(
        member.userId === currentUserId
          ? `Votre rôle est maintenant : ${roleName}.`
          : `Rôle de ${result.member.email} mis à jour : ${roleName}.`
      );
    } catch (caught) {
      handleApiError(caught, "Impossible de modifier le rôle de ce membre.");
    } finally {
      setMemberActionBusy(null);
    }
  }

  async function handleRemoveMember(member: TeamMember) {
    if (!teamDetail || memberActionBusy) {
      return;
    }

    const self = member.userId === currentUserId;
    const confirmed = window.confirm(
      self
        ? `Quitter l'équipe « ${teamDetail.name} » ? Vous perdrez l'accès à ses projets et à ses rapports partagés.`
        : `Retirer ${member.email} de l'équipe « ${teamDetail.name} » ? Ce membre perdra l'accès à ses projets et à ses rapports partagés.`
    );

    if (!confirmed) {
      return;
    }

    clearStatus();
    setMemberActionBusy(member.userId);

    try {
      await removeTeamMember(teamDetail.id, member.userId);
      const teamResult = await listTeams();
      setTeams(teamResult.teams);

      if (self) {
        const nextTeamId = teamResult.teams[0]?.id ?? "";
        setSelectedTeamId(nextTeamId);

        if (!nextTeamId) {
          setTeamDetail(null);
        }

        setNotice("Vous avez quitté l'équipe.");
      } else {
        const detailResult = await getTeamDetail(teamDetail.id);
        setTeamDetail(detailResult.team);
        setNotice(`${member.email} a été retiré de l'équipe.`);
      }
    } catch (caught) {
      handleApiError(caught, "Impossible de retirer ce membre.");
    } finally {
      setMemberActionBusy(null);
    }
  }

  async function handleCreateProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (projectBusy || !teamDetail) {
      return;
    }

    const name = newProjectName.trim();

    if (name.length === 0) {
      setNotice("");
      setError("Le nom du projet est obligatoire.");
      return;
    }

    clearStatus();
    setProjectBusy(true);

    try {
      const created = await createProject({ teamId: teamDetail.id, name });
      await onProjectsChanged();
      setNewProjectName("");
      setNotice(
        `Projet « ${created.project.name} » créé. Vous pouvez maintenant y rattacher des rapports.`
      );
    } catch (caught) {
      handleApiError(caught, "Impossible de créer le projet.");
    } finally {
      setProjectBusy(false);
    }
  }

  const teamProjects = projects.filter((project) => project.teamId === selectedTeamId);
  const adminCount = teamDetail
    ? teamDetail.members.filter((member) => member.role === "admin").length
    : 0;

  return (
    <section id="team-panel" className="panel team-panel" aria-labelledby="team-title">
      <div className="panel-head">
        <div>
          <h2 id="team-title">Équipes et projets</h2>
          <p className="hint account-intro">
            Regroupez les rapports par projet et partagez-les en lecture avec votre équipe.
          </p>
        </div>
      </div>

      <p
        id="team-status"
        className={error ? "status is-error team-status" : "status team-status"}
        role="status"
        aria-live="polite"
      >
        {error || notice}
      </p>

      <div className="team-columns">
        <div className="team-block">
          <h3 className="team-heading">Vos équipes</h3>

          {teamsLoading ? (
            <p className="hint">Chargement des équipes…</p>
          ) : teams.length === 0 ? (
            <p className="hint">
              Aucune équipe pour le moment. Créez-en une pour partager des rapports avec vos
              collègues.
            </p>
          ) : (
            <ul className="team-list">
              {teams.map((team) => (
                <li key={team.id}>
                  <button
                    type="button"
                    className={
                      team.id === selectedTeamId ? "team-select is-active" : "team-select"
                    }
                    aria-pressed={team.id === selectedTeamId}
                    onClick={() => selectTeam(team.id)}
                  >
                    <span className="team-select-name">{team.name}</span>
                    <span className="team-select-role">{roleLabel(team.role)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <form className="team-form" onSubmit={(event) => void handleCreateTeam(event)} noValidate>
            <label className="label-text" htmlFor="new-team-name">
              Créer une équipe
            </label>
            <div className="team-form-row">
              <input
                id="new-team-name"
                name="team-name"
                type="text"
                autoComplete="off"
                maxLength={80}
                placeholder="Nom de l'équipe"
                value={newTeamName}
                onChange={(event) => setNewTeamName(event.target.value)}
              />
              <button type="submit" className="btn" disabled={teamBusy}>
                {teamBusy ? "Création…" : "Créer"}
              </button>
            </div>
          </form>
        </div>

        <div className="team-block">
          {teamLoading && !teamDetail ? (
            <p className="hint">Chargement de l'équipe…</p>
          ) : teamDetail ? (
            <>
              <h3 className="team-heading">{teamDetail.name}</h3>
              <p className="hint team-role-hint">Votre rôle : {roleLabel(teamDetail.role)}</p>

              <h4 className="team-subheading">Membres ({teamDetail.members.length})</h4>
              <ul className="member-list">
                {teamDetail.members.map((member) => {
                  const self = member.userId === currentUserId;
                  const busy = memberActionBusy === member.userId;
                  const soleAdmin = member.role === "admin" && adminCount <= 1;
                  const soleAdminHint = soleAdmin
                    ? "Une équipe doit conserver au moins un administrateur."
                    : undefined;

                  return (
                    <li key={member.userId} className="member-item">
                      <div className="member-identity">
                        <span className="member-email">
                          {member.email}
                          {self ? " (vous)" : ""}
                        </span>
                        <span className="member-role">{roleLabel(member.role)}</span>
                      </div>

                      {teamDetail.role === "admin" ? (
                        <div className="member-actions">
                          <select
                            aria-label={`Rôle de ${member.email}`}
                            value={member.role}
                            disabled={busy || soleAdmin}
                            title={soleAdminHint}
                            onChange={(event) =>
                              void handleRoleChange(member, event.target.value as TeamRole)
                            }
                          >
                            <option value="membre">Membre</option>
                            <option value="admin">Administrateur</option>
                          </select>
                          <button
                            type="button"
                            className="btn btn-small btn-quiet"
                            disabled={busy || soleAdmin}
                            title={soleAdminHint}
                            onClick={() => void handleRemoveMember(member)}
                          >
                            {busy ? "…" : self ? "Quitter" : "Retirer"}
                          </button>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>

              {teamDetail.role === "admin" ? (
                <form
                  className="team-form"
                  onSubmit={(event) => void handleAddMember(event)}
                  noValidate
                >
                  <label className="label-text" htmlFor="member-email">
                    Ajouter un membre
                  </label>
                  <div className="team-form-row">
                    <input
                      id="member-email"
                      name="member-email"
                      type="email"
                      inputMode="email"
                      autoComplete="off"
                      maxLength={254}
                      placeholder="collegue@exemple.com"
                      value={memberEmail}
                      onChange={(event) => setMemberEmail(event.target.value)}
                    />
                    <button type="submit" className="btn" disabled={memberBusy}>
                      {memberBusy ? "Ajout…" : "Ajouter"}
                    </button>
                  </div>
                </form>
              ) : (
                <p className="hint">Seul un administrateur peut ajouter des membres.</p>
              )}

              <h4 className="team-subheading">Projets ({teamProjects.length})</h4>
              {teamProjects.length === 0 ? (
                <p className="hint">Aucun projet dans cette équipe.</p>
              ) : (
                <ul className="project-list">
                  {teamProjects.map((project) => (
                    <li key={project.id} className="project-item">
                      <span className="project-name">{project.name}</span>
                      {project.description ? (
                        <span className="project-description">{project.description}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}

              <form
                className="team-form"
                onSubmit={(event) => void handleCreateProject(event)}
                noValidate
              >
                <label className="label-text" htmlFor="new-project-name">
                  Créer un projet
                </label>
                <div className="team-form-row">
                  <input
                    id="new-project-name"
                    name="project-name"
                    type="text"
                    autoComplete="off"
                    maxLength={120}
                    placeholder="Nom du projet"
                    value={newProjectName}
                    onChange={(event) => setNewProjectName(event.target.value)}
                  />
                  <button type="submit" className="btn" disabled={projectBusy}>
                    {projectBusy ? "Création…" : "Créer"}
                  </button>
                </div>
              </form>
            </>
          ) : (
            <p className="hint">
              Sélectionnez ou créez une équipe pour voir ses membres et ses projets.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
