package server

import (
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	draftReviewCommentLimit = 2000 // UTF-8 bytes
	draftReviewCommentCount = 50
	draftReviewBodyLimit    = 8 * 1024
)

type draftPreviewFeedback struct {
	Comments []string `json:"comments"`
	Approved bool     `json:"approved"`
}

type draftPreviewCopy struct {
	Name   string      `json:"name"`
	Style  string      `json:"style"`
	Blocks []pageBlock `json:"blocks"`
}

type draftPreviewReview struct {
	Nonce    [32]byte             `json:"nonce"`
	Feedback draftPreviewFeedback `json:"feedback"`
	Copy     draftPreviewCopy     `json:"copy"`
}

func newDraftPreviewReview(req deploymentRequest) *draftPreviewReview {
	design := draftPreviewCopy{Name: req.Name, Style: req.Style, Blocks: make([]pageBlock, 0, len(req.Blocks))}
	for i, source := range req.Blocks {
		block := pageBlock{
			ID: "block-" + strconv.Itoa(i+1), Type: source.Type, Align: source.Align, Size: source.Size, Beside: source.Beside,
		}
		switch source.Type {
		case "heading", "text", "button", "contact", "waitlist":
			block.Text = source.Text
		case "image":
			block.Alt = source.Alt
			// Keep ordinary image assets, not credentials, signed URLs, or checkout links.
			if safePageURL(source.URL) && !strings.ContainsAny(source.URL, "?#") {
				u, _ := url.Parse(source.URL)
				host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
				if host != "stripe.com" && !strings.HasSuffix(host, ".stripe.com") {
					block.URL = source.URL
				}
			}
		}
		// Button destinations are deliberately blank; they may be payment or private action URLs.
		design.Blocks = append(design.Blocks, block)
	}
	return &draftPreviewReview{Feedback: draftPreviewFeedback{Comments: []string{}}, Copy: design}
}

func readDraftPreviewFeedback(rw http.ResponseWriter, path string) {
	preview, err := loadDraftPreview(path)
	switch {
	case errors.Is(err, os.ErrNotExist):
		jsonError(rw, 404, "preview_not_found", "There is no shared draft preview.")
	case err != nil:
		draftPreviewError(rw)
	case !time.Now().Before(preview.ExpiresAt):
		jsonError(rw, 410, "preview_expired", "The shared draft preview has expired.")
	case preview.Review == nil:
		jsonError(rw, 409, "review_not_enabled", "Client review is not enabled for this preview.")
	default:
		builderJSON(rw, 200, preview.Review.Feedback)
	}
}

func writeDraftPreviewCopy(rw http.ResponseWriter, r *http.Request, design draftPreviewCopy) {
	rw.Header().Set("Content-Type", "application/json; charset=utf-8")
	rw.Header().Set("Content-Disposition", `attachment; filename="cookist-draft-copy.json"`)
	if r.Method == http.MethodGet {
		_ = json.NewEncoder(rw).Encode(design)
	}
}

var draftReviewHostPattern = regexp.MustCompile(`^[a-z0-9.-]+$`)

func draftReviewOrigin(raw string) string {
	if !validFormOrigin(raw) || strings.ContainsAny(raw, "?#") {
		return ""
	}
	u, _ := url.Parse(raw)
	host := strings.ToLower(u.Hostname())
	if strings.Contains(host, ":") {
		ip := net.ParseIP(host)
		if ip == nil {
			return ""
		}
		host = "[" + ip.String() + "]"
	} else if !draftReviewHostPattern.MatchString(host) {
		return ""
	}
	if port := u.Port(); port != "" {
		number, err := strconv.Atoi(port)
		if err != nil || number < 1 || number > 65535 {
			return ""
		}
		if number != 443 {
			host += ":" + strconv.Itoa(number)
		}
	}
	return "https://" + host
}

func (w *deploymentWorker) draftReviewRequestOrigin(r *http.Request) string {
	origin := draftReviewOrigin(w.draftPreviewOrigin())
	if draftReviewOrigin("https://"+r.Host) != origin {
		return ""
	}
	return origin
}

func (w *deploymentWorker) writeDraftPreviewPage(rw http.ResponseWriter, r *http.Request, preview draftPreview, notice string) {
	page := preview.HTML
	if origin := w.draftReviewRequestOrigin(r); preview.Review != nil && origin != "" {
		rw.Header().Set("Content-Security-Policy", "sandbox allow-forms allow-downloads; default-src 'none'; style-src 'unsafe-inline'; img-src https:; form-action "+
			origin+draftPreviewPath+"; base-uri 'none'; frame-ancestors 'none'")
		if r.Method != http.MethodHead {
			nonce := hex.EncodeToString(preview.Review.Nonce[:])
			panel := `<aside class="draft-preview-banner"><h2>Client review</h2>` +
				`<p>Feedback is shared with the draft owner. Your name is not recorded.</p>` +
				`<p><a href="?download=1" download>Download editable design copy (JSON)</a></p>`
			if notice != "" {
				panel += `<p role="status">` + html.EscapeString(notice) + `</p>`
			}
			panel += fmt.Sprintf(`<form method="post"><input type="hidden" name="nonce" value="%s"><label>Comment `+
				`<textarea name="comment" rows="3" maxlength="%d" required></textarea></label> `+
				`<button name="action" value="comment">Send comment</button></form>`, nonce, draftReviewCommentLimit)
			if preview.Review.Feedback.Approved {
				panel += `<p>This draft has been approved.</p>`
			} else {
				panel += `<form method="post"><input type="hidden" name="nonce" value="` + nonce +
					`"><button name="action" value="approve">Approve draft</button></form>`
			}
			page = strings.TrimSuffix(page, "</body></html>") + panel + `</aside></body></html>`
		}
	}
	rw.Header().Set("Content-Type", "text/html; charset=utf-8")
	if r.Method != http.MethodHead {
		_, _ = io.WriteString(rw, page)
	}
}

func (w *deploymentWorker) submitDraftReview(rw http.ResponseWriter, r *http.Request, path string, hash [32]byte) {
	origin := w.draftReviewRequestOrigin(r)
	origins := r.Header.Values("Origin")
	// A sandboxed, no-referrer document posts with an opaque origin. Require its
	// per-preview nonce as well as a correctly addressed request and browser origin.
	if origin == "" || len(origins) != 1 || (origins[0] != "null" && origins[0] != origin) {
		http.Error(rw, "This review form must be submitted from the draft preview.", http.StatusForbidden)
		return
	}
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/x-www-form-urlencoded" {
		http.Error(rw, "Submit the draft review form.", http.StatusUnsupportedMediaType)
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(rw, r.Body, draftReviewBodyLimit))
	if err != nil {
		var limitErr *http.MaxBytesError
		if errors.As(err, &limitErr) {
			http.Error(rw, "The review form is too large.", http.StatusRequestEntityTooLarge)
		} else {
			http.Error(rw, "Unable to read the review form.", http.StatusBadRequest)
		}
		return
	}
	form, err := url.ParseQuery(string(body))
	nonce, nonceErr := hex.DecodeString(form.Get("nonce"))
	action := form.Get("action")
	comment := strings.TrimSpace(form.Get("comment"))
	isComment := action == "comment" && len(form) == 3 && len(form["comment"]) == 1 && validDraftReviewComment(comment)
	isApproval := action == "approve" && len(form) == 2
	if err != nil || len(form["action"]) != 1 || len(form["nonce"]) != 1 || (!isComment && !isApproval) {
		http.Error(rw, "Submit a comment of up to 2000 bytes or approve the draft.", http.StatusBadRequest)
		return
	}
	w.mu.Lock()
	preview, ok := authorizedDraftPreview(rw, path, hash)
	if !ok {
		w.mu.Unlock()
		return
	}
	if preview.Review == nil || nonceErr != nil || subtle.ConstantTimeCompare(nonce, preview.Review.Nonce[:]) != 1 {
		w.mu.Unlock()
		http.Error(rw, "This review form is no longer valid. Reopen the preview to continue.", http.StatusForbidden)
		return
	}
	feedback := &preview.Review.Feedback
	notice := "Approval recorded."
	if isComment {
		if len(feedback.Comments) >= draftReviewCommentCount {
			w.mu.Unlock()
			http.Error(rw, "This preview has reached its comment limit.", http.StatusConflict)
			return
		}
		feedback.Comments = append(feedback.Comments, comment)
		notice = "Comment sent."
	}
	if isComment || !feedback.Approved {
		if isApproval {
			feedback.Approved = true
		}
		data, err := json.Marshal(preview)
		if err == nil {
			err = atomicBuilderFile(path, data)
		}
		if err != nil {
			w.mu.Unlock()
			draftPreviewError(rw)
			return
		}
	}
	w.mu.Unlock()
	w.writeDraftPreviewPage(rw, r, preview, notice)
}

func validDraftReviewComment(comment string) bool {
	if comment == "" || len(comment) > draftReviewCommentLimit || !utf8.ValidString(comment) {
		return false
	}
	return strings.IndexFunc(comment, func(r rune) bool {
		return unicode.IsControl(r) && r != '\t' && r != '\r' && r != '\n'
	}) < 0
}
