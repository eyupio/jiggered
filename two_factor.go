package main

import (
	"context"
	"database/sql"
	"encoding/base64"
	"errors"
	"net/http"
	"time"

	"github.com/eyupio/jiggered/internal/qr"
)

// challengeCookiePath is the only endpoint that reads the two-step challenge cookie, so the cookie
// is scoped there and the browser never attaches it to any other request.
const challengeCookiePath = "/api/auth/two-step"

// A code advances the stored step atomically. Recovery codes are single-use hashes.
func (s *server) consumeFactor(ctx context.Context, tx *sql.Tx, id int64, code string, optional bool) error {
	var secret string
	var enabled int
	var last int64
	err := tx.QueryRowContext(ctx, `SELECT secret,enabled,last_step FROM account_security WHERE user_id=?`, id).Scan(&secret, &enabled, &last)
	if errors.Is(err, sql.ErrNoRows) || err == nil && enabled == 0 {
		if optional {
			return nil
		}
		return errors.New("Two-step verification is not enabled.")
	}
	if err != nil {
		return err
	}
	if looksLikeRecoveryCode(code) {
		res, err := tx.ExecContext(ctx, `DELETE FROM recovery_codes WHERE user_id=? AND code_hash=?`, id, hashToken(normaliseCode(code)))
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 1 {
			return nil
		}
		return errors.New("Invalid or used recovery code.")
	}
	plain, err := s.cryptSecret(secret, false)
	if err != nil {
		return err
	}
	step, ok := matchTOTP(plain, code, time.Now())
	if !ok || step <= last {
		return errors.New("Invalid or used authenticator code.")
	}
	res, err := tx.ExecContext(ctx, `UPDATE account_security SET last_step=? WHERE user_id=? AND last_step<? AND enabled=1`, step, id, step)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return errors.New("This code was already used.")
	}
	return nil
}
func (s *server) beginTwoFactor(w http.ResponseWriter, r *http.Request, u *user, hash []byte) (bool, error) {
	var secret string
	err := s.db.QueryRowContext(r.Context(), `SELECT secret FROM account_security WHERE user_id=? AND enabled=1`, u.ID).Scan(&secret)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	token, err := randomHex(32)
	if err != nil {
		return false, err
	}
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	// One pending login per user keeps challenge storage bounded; restarting sign-in replaces it.
	if _, err = tx.ExecContext(r.Context(), `DELETE FROM login_challenges WHERE user_id=?`, u.ID); err == nil {
		_, err = tx.ExecContext(r.Context(), `INSERT INTO login_challenges(token_hash,user_id,password_hash,secret,ua,ip,expires) VALUES(?,?,?,?,?,?,?)`, hashToken(token), u.ID, string(hash), secret, cleanText(r.UserAgent(), 200), ipKey(s.clientIP(r)), time.Now().Add(5*time.Minute).Unix())
	}
	if err != nil {
		return false, err
	}
	if err = tx.Commit(); err != nil {
		return false, err
	}
	// Scoped to the endpoint that consumes it: the browser never sends this short-lived cookie elsewhere,
	// so a stray log, mirror or future handler that reads cookies cannot see it.
	http.SetCookie(w, &http.Cookie{Name: "jiggered_challenge", Value: token, Path: challengeCookiePath, MaxAge: 300, HttpOnly: true, Secure: s.settings().SecureCookie, SameSite: http.SameSiteStrictMode})
	http.Redirect(w, r, "/login?step=2", http.StatusSeeOther)
	return true, nil
}
func (s *server) finishTwoFactor(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("X-Requested-With") != "jiggered" || !s.sameSiteLogin(r) {
		http.Error(w, "forbidden", 403)
		return
	}
	var in struct {
		Code string `json:"code"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	cookie, err := r.Cookie("jiggered_challenge")
	if err != nil || len(cookie.Value) != 64 {
		jsonError(w, 400, "Sign-in expired. Enter your username and password again.")
		return
	}
	giveIP, ok := s.ipLimit.take(ipKey(s.clientIP(r)))
	if !ok {
		jsonError(w, 429, "Too many attempts. Wait 15 minutes.")
		return
	}
	// Attempts persist even when the transaction below rolls back on a wrong code.
	res, err := s.db.ExecContext(r.Context(), `UPDATE login_challenges SET attempts=attempts+1 WHERE token_hash=? AND expires>? AND attempts<5 AND ua=? AND ip=?`, hashToken(cookie.Value), time.Now().Unix(), cleanText(r.UserAgent(), 200), ipKey(s.clientIP(r)))
	if err != nil {
		serverError(w, r, err)
		return
	}
	if n, _ := res.RowsAffected(); n != 1 {
		jsonError(w, 400, "Sign-in expired. Enter your username and password again.")
		return
	}
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		serverError(w, r, err)
		return
	}
	defer tx.Rollback()
	var id int64
	var name, verified, secret string
	err = tx.QueryRowContext(r.Context(), `SELECT u.id,u.username,c.password_hash,c.secret FROM login_challenges c JOIN users u ON u.id=c.user_id JOIN account_security a ON a.user_id=u.id WHERE c.token_hash=? AND c.expires>? AND u.disabled=0 AND u.password_hash=c.password_hash AND a.enabled=1 AND a.secret=c.secret`, hashToken(cookie.Value), time.Now().Unix()).Scan(&id, &name, &verified, &secret)
	if err != nil {
		jsonError(w, 400, "Sign-in expired. Enter your username and password again.")
		return
	}
	giveUser, ok := s.userLimit.take("2fa:" + name)
	if !ok {
		jsonError(w, 429, "Too many code attempts. Wait 15 minutes.")
		return
	}
	if err = s.consumeFactor(r.Context(), tx, id, in.Code, false); err != nil {
		jsonError(w, 400, "That code is invalid or already used. Enter the current code or an unused recovery code.")
		return
	}
	token, err := randomHex(32)
	if err != nil {
		serverError(w, r, err)
		return
	}
	sid, err := randomHex(8)
	if err != nil {
		serverError(w, r, err)
		return
	}
	now := time.Now()
	exp := now.Add(sessionTTL)
	if _, err = tx.ExecContext(r.Context(), `INSERT INTO sessions(token_hash,sid,user_id,created_at,last_seen_at,expires_at,ip,user_agent) VALUES(?,?,?,?,?,?,?,?)`, hashToken(token), sid, id, now.Unix(), now.Unix(), exp.Unix(), s.clientIP(r), cleanText(r.UserAgent(), 200)); err != nil {
		serverError(w, r, err)
		return
	}
	for _, q := range []string{`DELETE FROM login_challenges WHERE user_id=?`, `UPDATE users SET last_login_at=strftime('%s','now') WHERE id=?`} {
		if _, err = tx.ExecContext(r.Context(), q, id); err != nil {
			serverError(w, r, err)
			return
		}
	}
	if _, err = tx.ExecContext(r.Context(), `DELETE FROM sessions WHERE user_id=? AND token_hash NOT IN (SELECT token_hash FROM sessions WHERE user_id=? ORDER BY last_seen_at DESC,rowid DESC LIMIT ?)`, id, id, maxSessionsPerUser); err != nil {
		serverError(w, r, err)
		return
	}
	if err = tx.Commit(); err != nil {
		serverError(w, r, err)
		return
	}
	giveIP()
	giveUser()
	s.userLimit.reset(name)
	s.setSessionCookie(w, token, exp)
	http.SetCookie(w, &http.Cookie{Name: "jiggered_challenge", Value: "", Path: challengeCookiePath, MaxAge: -1, HttpOnly: true, Secure: s.settings().SecureCookie, SameSite: http.SameSiteStrictMode})
	s.audit(r.Context(), name, "login", name, "two-step verified", s.clientIP(r))
	writeJSON(w, 200, map[string]string{"message": "Signed in."})
}

// beginVerifiedTx opens the transaction a two-step change runs in and checks, inside it, that the password the person
// just entered is still the account's current one and this session is still live. When it can't go on it has answered
// the request and returns false; otherwise the caller must roll the transaction back, normally with a defer.
func (s *server) beginVerifiedTx(w http.ResponseWriter, r *http.Request) (*sql.Tx, bool) {
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		serverError(w, r, err)
		return nil, false
	}
	if err = verifiedPasswordTx(r.Context(), tx, authOf(r)); err != nil {
		tx.Rollback()
		jsonError(w, 409, err.Error())
		return nil, false
	}
	return tx, true
}

func (s *server) twoFactorAction(w http.ResponseWriter, r *http.Request) {
	a := authOf(r)
	var in struct {
		Action   string `json:"action"`
		Password string `json:"password"`
		Code     string `json:"code"`
	}
	if !readJSON(w, r, &in) || !s.verifyOwnPassword(w, r, a.u, in.Password) {
		return
	}
	// Successful password entry must not refund guesses at the separate factor budget.
	give, ok := s.userLimit.take("2fa:" + a.u.Username)
	if !ok {
		jsonError(w, 429, "Too many code attempts. Wait 15 minutes.")
		return
	}
	tx, ok := s.beginVerifiedTx(w, r)
	if !ok {
		return
	}
	defer tx.Rollback()
	var enabled int
	err := tx.QueryRowContext(r.Context(), `SELECT enabled FROM account_security WHERE user_id=?`, a.u.ID).Scan(&enabled)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		serverError(w, r, err)
		return
	}
	result := map[string]any{}
	var done bool
	switch in.Action {
	case "setup":
		done = s.startTwoFactorSetup(w, r, tx, a, enabled, result)
	case "cancel":
		done = s.cancelTwoFactorSetup(w, r, tx, a, result)
	case "enable":
		done = s.enableTwoFactor(w, r, tx, a, enabled, in.Code, result)
	case "disable", "regenerate":
		done = s.disableOrRegenerateTwoFactor(w, r, tx, a, in.Action, in.Code, result)
	default:
		jsonError(w, 400, "Unknown security action.")
		return
	}
	if !done {
		return
	}
	if in.Action != "setup" && in.Action != "cancel" {
		if _, err = tx.ExecContext(r.Context(), `DELETE FROM sessions WHERE user_id=? AND sid!=?`, a.u.ID, a.sid); err != nil {
			serverError(w, r, err)
			return
		}
		if _, err = tx.ExecContext(r.Context(), `DELETE FROM login_challenges WHERE user_id=?`, a.u.ID); err != nil {
			serverError(w, r, err)
			return
		}
	}
	if err = tx.Commit(); err != nil {
		serverError(w, r, err)
		return
	}
	give()
	s.audit(r.Context(), a.u.Username, "two_factor_"+in.Action, a.u.Username, "", s.clientIP(r))
	writeJSON(w, 200, result)
}

// startTwoFactorSetup begins authenticator setup: it makes a secret and its QR code and keeps the secret, sealed, for ten
// minutes. Each of these helpers returns false after it has already written the error response.
func (s *server) startTwoFactorSetup(w http.ResponseWriter, r *http.Request, tx *sql.Tx, a *authInfo, enabled int, result map[string]any) bool {
	if enabled == 1 {
		jsonError(w, 409, "Two-step verification is already enabled. Disable it before setting up another device.")
		return false
	}
	secret := newTOTPSecret()
	sealed, err := s.cryptSecret(secret, true)
	if err != nil {
		jsonError(w, 400, err.Error())
		return false
	}
	uri := totpURI(secret, "Jiggered ("+r.Host+")", a.u.Username)
	code, err := qr.Encode([]byte(uri))
	if err != nil {
		serverError(w, r, err)
		return false
	}
	if _, err = tx.ExecContext(r.Context(), `INSERT INTO account_security(user_id,pending_secret,pending_until) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET pending_secret=excluded.pending_secret,pending_until=excluded.pending_until`, a.u.ID, sealed, time.Now().Add(10*time.Minute).Unix()); err != nil {
		serverError(w, r, err)
		return false
	}
	result["secret"] = secret
	result["qr"] = "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString([]byte(code.SVG("#142a22", "#ffffff")))
	result["message"] = "Scan the QR code, then confirm a code from your app. Setup expires in 10 minutes."
	return true
}

// cancelTwoFactorSetup drops a pending setup and leaves any enabled protection as it was.
func (s *server) cancelTwoFactorSetup(w http.ResponseWriter, r *http.Request, tx *sql.Tx, a *authInfo, result map[string]any) bool {
	if _, err := tx.ExecContext(r.Context(), `UPDATE account_security SET pending_secret='',pending_until=0 WHERE user_id=?`, a.u.ID); err != nil {
		serverError(w, r, err)
		return false
	}
	result["message"] = "Authenticator setup cancelled. Existing protection is unchanged."
	return true
}

// enableTwoFactor turns protection on once the person proves they can produce a code, and shows the recovery codes.
func (s *server) enableTwoFactor(w http.ResponseWriter, r *http.Request, tx *sql.Tx, a *authInfo, enabled int, code string, result map[string]any) bool {
	var err error
	if enabled == 1 {
		jsonError(w, 409, "Two-step verification is already enabled.")
		return false
	}
	var sealed string
	var expires int64
	if err = tx.QueryRowContext(r.Context(), `SELECT pending_secret,pending_until FROM account_security WHERE user_id=?`, a.u.ID).Scan(&sealed, &expires); err != nil || sealed == "" || expires <= time.Now().Unix() {
		jsonError(w, 400, "Setup expired. Start again.")
		return false
	}
	secret, err := s.cryptSecret(sealed, false)
	if err != nil {
		jsonError(w, 400, err.Error())
		return false
	}
	step, ok := matchTOTP(secret, code, time.Now())
	if !ok {
		jsonError(w, 400, "Enter the six-digit code from your authenticator app.")
		return false
	}
	if _, err = tx.ExecContext(r.Context(), `UPDATE account_security SET secret=?,enabled=1,last_step=?,pending_secret='',pending_until=0 WHERE user_id=?`, sealed, step, a.u.ID); err != nil {
		serverError(w, r, err)
		return false
	}
	codes, err := saveRecoveryCodes(r.Context(), tx, a.u.ID)
	if err != nil {
		serverError(w, r, err)
		return false
	}
	result["codes"] = codes
	result["message"] = "Two-step verification enabled. Save these recovery codes now; they are shown once. Other devices were signed out."
	return true
}

// disableOrRegenerateTwoFactor needs a current code or an unused recovery code, then either turns protection off or
// replaces the recovery codes.
func (s *server) disableOrRegenerateTwoFactor(w http.ResponseWriter, r *http.Request, tx *sql.Tx, a *authInfo, action, code string, result map[string]any) bool {
	var err error
	if err = s.consumeFactor(r.Context(), tx, a.u.ID, code, false); err != nil {
		jsonError(w, 400, "Enter your current authenticator code or an unused recovery code.")
		return false
	}
	if action == "disable" {
		if _, err = tx.ExecContext(r.Context(), `UPDATE account_security SET secret='',enabled=0,last_step=-1,pending_secret='',pending_until=0 WHERE user_id=?`, a.u.ID); err != nil {
			serverError(w, r, err)
			return false
		}
		if _, err = tx.ExecContext(r.Context(), `DELETE FROM recovery_codes WHERE user_id=?`, a.u.ID); err != nil {
			serverError(w, r, err)
			return false
		}
		result["message"] = "Two-step verification disabled. Other devices were signed out."
	} else {
		codes, err := saveRecoveryCodes(r.Context(), tx, a.u.ID)
		if err != nil {
			serverError(w, r, err)
			return false
		}
		result["codes"] = codes
		result["message"] = "New recovery codes created. All previous codes are invalid."
	}
	return true
}

func saveRecoveryCodes(ctx context.Context, tx *sql.Tx, id int64) ([]string, error) {
	codes := newRecoveryCodes()
	if _, err := tx.ExecContext(ctx, `DELETE FROM recovery_codes WHERE user_id=?`, id); err != nil {
		return nil, err
	}
	for _, c := range codes {
		if _, err := tx.ExecContext(ctx, `INSERT INTO recovery_codes(user_id,code_hash) VALUES(?,?)`, id, hashToken(normaliseCode(c))); err != nil {
			return nil, err
		}
	}
	return codes, nil
}
func (s *server) adminResetTwoFactor(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Password string `json:"password"`
		Code     string `json:"code"`
	}
	if !readJSON(w, r, &in) || !s.verifyOwnPassword(w, r, authOf(r).u, in.Password) {
		return
	}
	target, err := s.userByName(r.Context(), r.PathValue("name"))
	if err != nil {
		jsonError(w, 404, "Account not found.")
		return
	}
	if target.ID == authOf(r).u.ID {
		jsonError(w, 400, "Manage your own two-step verification in Account.")
		return
	}
	tx, ok := s.beginVerifiedTx(w, r)
	if !ok {
		return
	}
	defer tx.Rollback()
	give, ok := s.userLimit.take("2fa:" + authOf(r).u.Username)
	if !ok {
		jsonError(w, 429, "Too many code attempts. Wait 15 minutes.")
		return
	}
	if err = s.consumeFactor(r.Context(), tx, authOf(r).u.ID, in.Code, true); err != nil {
		jsonError(w, 400, "Enter your current authenticator code or recovery code.")
		return
	}
	for _, q := range []string{`UPDATE account_security SET secret='',enabled=0,last_step=-1,pending_secret='',pending_until=0 WHERE user_id=?`, `DELETE FROM recovery_codes WHERE user_id=?`, `DELETE FROM login_challenges WHERE user_id=?`, `DELETE FROM sessions WHERE user_id=?`} {
		if _, err = tx.ExecContext(r.Context(), q, target.ID); err != nil {
			serverError(w, r, err)
			return
		}
	}
	if err = tx.Commit(); err != nil {
		serverError(w, r, err)
		return
	}
	give()
	s.audit(r.Context(), authOf(r).u.Username, "two_factor_admin_reset", target.Username, "all sessions revoked", s.clientIP(r))
	writeJSON(w, 200, map[string]string{"message": "Two-step verification reset. All devices were signed out."})
}
