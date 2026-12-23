import { useEffect, useState } from "react"
import { api, type Invitation, setToken } from "./api.ts"

export function AcceptInvite({ token, home }: { token: string; home: string }) {
  const [invite, setInvite] = useState<Invitation>()
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [password, setPassword] = useState("")
  const [repeat, setRepeat] = useState("")
  const [accepted, setAccepted] = useState(false)

  useEffect(() => {
    async function check() {
      try {
        setInvite(await api.invitation(token))
      } catch (error) {
        setError(error instanceof Error ? error.message : "Open the link in your invitation email.")
      }
    }
    void check()
  }, [token])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!invite || busy) return
    if (password !== repeat) return setError("The passwords don’t match.")
    if (password.trim() !== password) return setError("Remove the spaces at the start or end of your password.")
    setBusy(true)
    setError("")
    try {
      await api.acceptInvitation(token, password)
      setAccepted(true)
      history.replaceState(null, "", home)
      const result = await api.login(invite.email, password)
      setToken(result.token)
      location.replace(home)
    } catch (error) {
      setError(error instanceof Error ? error.message : "Please try again.")
      setBusy(false)
    }
  }

  return (
    <div className="login">
      <div className="loginbox">
        <div className="loginhead">
          <h1>{accepted ? "Password set" : "Set your password"}</h1>
          {invite && (
            <p>
              {invite.email} · {invite.role}
            </p>
          )}
        </div>
        <form className="card" onSubmit={submit}>
          <div className="cardbody">
            {error && <p role="alert">{error}</p>}
            {accepted || !invite ? (
              error ? (
                <a href={home}>Go to sign in</a>
              ) : (
                <p>{accepted ? "Signing in…" : "Checking your invitation…"}</p>
              )
            ) : (
              <>
                <input type="hidden" autoComplete="username" value={invite.email} />
                <label className="f">
                  <span className="fl">New password</span>
                  <input
                    type="password"
                    required
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={256}
                    value={password}
                    onChange={event => setPassword(event.target.value)}
                  />
                  <span className="fh">Use at least 12 characters.</span>
                </label>
                <label className="f">
                  <span className="fl">Confirm password</span>
                  <input
                    type="password"
                    required
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={256}
                    value={repeat}
                    onChange={event => setRepeat(event.target.value)}
                  />
                </label>
                <button className="btn primary" type="submit" disabled={busy}>
                  {busy ? "Saving…" : "Set password and sign in"}
                </button>
              </>
            )}
          </div>
        </form>
      </div>
    </div>
  )
}
