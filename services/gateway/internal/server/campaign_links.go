package server

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const campaignLinkLimit = 20
const campaignLinkFile = "campaign-links.json"

var campaignLinkID = regexp.MustCompile(`^[a-f0-9]{12}$`)

type campaignTags struct {
	Source   string `json:"source"`
	Campaign string `json:"campaign"`
}

type campaignLink struct {
	ID string `json:"id"`
	campaignTags
}

func readCampaignLinks(dir string) ([]campaignLink, error) {
	data, err := os.ReadFile(filepath.Join(dir, campaignLinkFile))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var links []campaignLink
	if err := json.Unmarshal(data, &links); err != nil {
		return nil, err
	}
	if links == nil || len(links) > campaignLinkLimit {
		return nil, errors.New("invalid campaign links")
	}
	for _, link := range links {
		if !campaignLinkID.MatchString(link.ID) || !campaignLabel.MatchString(link.Source) || !campaignLabel.MatchString(link.Campaign) {
			return nil, errors.New("invalid campaign link")
		}
	}
	return links, nil
}

func (w *deploymentWorker) campaignLinksAvailable(d deployment) bool {
	return w.publicOrigin != "" && d.Status == "ready" && websiteURLPattern.MatchString(d.URL)
}

func campaignLinkStorageError(rw http.ResponseWriter, err error) {
	log.Printf("campaign link storage failed: %v", err)
	jsonError(rw, 500, "storage_error", "Unable to access campaign links. Please try again.")
}

func (w *deploymentWorker) campaignLinkReport(id string, links []campaignLink, canCreate bool) any {
	type shareLink struct {
		campaignTags
		URL string `json:"url"`
	}
	result := make([]shareLink, 0, len(links))
	for _, link := range links {
		result = append(result, shareLink{link.campaignTags, w.publicOrigin + "/go/" + id + "/" + link.ID})
	}
	return struct {
		CanCreate bool        `json:"canCreate"`
		Links     []shareLink `json:"links"`
	}{canCreate, result}
}

// Call under the deployment worker's lock after checking deployment ownership.
func (w *deploymentWorker) createCampaignLink(rw http.ResponseWriter, r *http.Request, access deploymentAccess, dir string, d deployment) {
	if r.Method != http.MethodPost {
		rw.Header().Set("Allow", "POST")
		jsonError(rw, 405, "method_not_allowed", "Use POST to create a campaign link.")
		return
	}
	if !access.CanCreate {
		jsonError(rw, 403, "forbidden", "You don't have permission to create campaign links.")
		return
	}
	if !w.campaignLinksAvailable(d) {
		jsonError(rw, 409, "campaign_links_unavailable", "Campaign links require a ready deployment and a configured HTTPS portal.")
		return
	}
	var tags campaignTags
	decoder := json.NewDecoder(http.MaxBytesReader(rw, r.Body, 512))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&tags) != nil || decoder.Decode(new(any)) != io.EOF {
		jsonError(rw, 400, "invalid_request", "Provide only a UTM source and campaign.")
		return
	}
	tags.Source = strings.ToLower(strings.TrimSpace(tags.Source))
	tags.Campaign = strings.ToLower(strings.TrimSpace(tags.Campaign))
	if !campaignLabel.MatchString(tags.Source) || !campaignLabel.MatchString(tags.Campaign) {
		jsonError(rw, 400, "invalid_campaign", "Provide valid UTM source and campaign tags.")
		return
	}
	links, err := readCampaignLinks(dir)
	if err != nil {
		campaignLinkStorageError(rw, err)
		return
	}
	rw.Header().Set("Cache-Control", "no-store")
	rw.Header().Set("Content-Type", "application/json")
	for _, link := range links {
		if link.campaignTags == tags {
			_ = json.NewEncoder(rw).Encode(w.campaignLinkReport(d.ID, links, true))
			return
		}
	}
	if len(links) >= campaignLinkLimit {
		jsonError(rw, 409, "campaign_link_limit", "This deployment already has 20 campaign links.")
		return
	}
	var random [6]byte
	if _, err := rand.Read(random[:]); err != nil {
		campaignLinkStorageError(rw, err)
		return
	}
	id := hex.EncodeToString(random[:])
	for _, link := range links {
		if link.ID == id {
			campaignLinkStorageError(rw, errors.New("campaign link ID collision"))
			return
		}
	}
	links = append(links, campaignLink{ID: id, campaignTags: tags})
	data, err := json.Marshal(links)
	if err == nil {
		err = atomicBuilderFile(filepath.Join(dir, campaignLinkFile), data)
	}
	if err != nil {
		campaignLinkStorageError(rw, err)
		return
	}
	rw.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(rw).Encode(w.campaignLinkReport(d.ID, links, true))
}

func (w *deploymentWorker) followCampaignLink(rw http.ResponseWriter, r *http.Request) {
	rw.Header().Set("Cache-Control", "no-store")
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/go/"), "/")
	if len(parts) != 2 || !idPattern.MatchString(parts[0]) || !campaignLinkID.MatchString(parts[1]) || w.publicOrigin == "" {
		jsonError(rw, 404, "not_found", "Campaign link not found.")
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		rw.Header().Set("Allow", "GET, HEAD")
		jsonError(rw, 405, "method_not_allowed", "Use GET or HEAD to follow a campaign link.")
		return
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	dir := filepath.Join(w.root, parts[0])
	d, err := readDeployment(dir, parts[0])
	if errors.Is(err, os.ErrNotExist) || (err == nil && !w.campaignLinksAvailable(d)) {
		jsonError(rw, 404, "not_found", "Campaign link not found.")
		return
	}
	if err != nil {
		campaignLinkStorageError(rw, err)
		return
	}
	links, err := readCampaignLinks(dir)
	if err != nil {
		campaignLinkStorageError(rw, err)
		return
	}
	for _, link := range links {
		if link.ID != parts[1] {
			continue
		}
		now := time.Now()
		if r.Method == http.MethodGet && w.allowFormEvent(d.ID+"/campaign-click", now, 120) {
			if err := recordLaunchEvent(dir, campaignKey(link.Source, link.Campaign), now, launchClick); err != nil {
				log.Printf("campaign click storage failed for site %s: %v", d.ID, err)
			}
		}
		tags := url.Values{"utm_source": {link.Source}, "utm_campaign": {link.Campaign}}
		http.Redirect(rw, r, d.URL+"/?"+tags.Encode(), http.StatusFound)
		return
	}
	jsonError(rw, 404, "not_found", "Campaign link not found.")
}
