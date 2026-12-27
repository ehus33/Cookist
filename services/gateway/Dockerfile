FROM golang:1.24-alpine AS build
WORKDIR /src
COPY services/gateway/ .
RUN go test ./... && CGO_ENABLED=0 go build -o /gateway .
FROM hashicorp/terraform:1.9.8 AS terraform
FROM node:24-alpine AS web
WORKDIR /src
ARG VITE_AUTH_MODE=demo
ARG VITE_COGNITO_ISSUER
ARG VITE_COGNITO_CLIENT_ID
ARG VITE_COGNITO_DOMAIN
ARG VITE_COGNITO_AMAZON_ENABLED=false
ARG VITE_COGNITO_ENTRA_PROVIDER
ARG VITE_COGNITO_SIGNUP_ENABLED=false
ARG VITE_LAUNCH_GATE_ENABLED=true
COPY package.json yarn.lock ./
COPY apps/web/package.json apps/web/package.json
RUN yarn install --frozen-lockfile --non-interactive
COPY apps/web apps/web
COPY services/gateway/assets/site_styles.css services/gateway/assets/site_styles.css
RUN NODE_OPTIONS=--max-old-space-size=1536 yarn build
FROM alpine:3.21
WORKDIR /app
COPY --from=build /gateway /usr/local/bin/gateway
COPY --from=terraform /bin/terraform /usr/local/bin/terraform
COPY --from=web /src/apps/web/dist /app/web
RUN mkdir -p /app/deployments && chown 65534:65534 /app/deployments && chmod 700 /app/deployments
ENV HOST=0.0.0.0 PORT=8080 CORE_URL=http://core:8081 WEB_DIST=/app/web
EXPOSE 8080
USER nobody
CMD ["gateway"]
