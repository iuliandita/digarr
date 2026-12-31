# Home Assistant and dashboards

Show pending recommendations on a dashboard, start a scan from Home Assistant, and approve or reject the top pick from a phone notification. Everything here uses Digarr's API and webhooks; there is nothing extra to install. To run Digarr itself in Home Assistant, or to use it from a voice assistant, see [Digarr for Home Assistant](../../deploy/home-assistant/DOCS.md).

Replace `http://digarr:3000` with an address the other app can reach.

## Create a token

In Digarr, open Settings > Account > API tokens. Dashboards only need a **read** token. Home Assistant needs **write** to start scans and approve. A token acts as the account that created it, so it sees and approves only that account's recommendations.

## Home Assistant

Put the whole header value in `secrets.yaml`:

```yaml
digarr_auth: "Bearer dga_<your-token>"
```

Save this as `packages/digarr.yaml`. Change the webhook ID to something random, because anyone who knows it can trigger the automation, and `mobile_app_your_phone` to your phone's notify action.

```yaml
rest:
  - resource: http://digarr:3000/api/v1/recommendations/counts
    headers:
      Authorization: !secret digarr_auth
    scan_interval: 300
    sensor:
      - name: Digarr pending
        unique_id: digarr_pending
        value_template: "{{ value_json.pending }}"
        state_class: measurement
        json_attributes:
          - approved
          - rejected

rest_command:
  digarr_run_scan:
    url: http://digarr:3000/api/v1/pipeline/run
    method: post
    headers:
      Authorization: !secret digarr_auth
  digarr_get_recommendation:
    url: "http://digarr:3000/api/v1/recommendations/{{ id }}"
    headers:
      Authorization: !secret digarr_auth
  digarr_set_status:
    url: "http://digarr:3000/api/v1/recommendations/{{ id }}"
    method: patch
    headers:
      Authorization: !secret digarr_auth
    content_type: application/json
    payload: '{"status": "{{ status }}"}'

automation:
  - alias: Digarr new recommendation
    triggers:
      - trigger: webhook
        webhook_id: digarr-CHANGE-ME-to-something-random
        allowed_methods: [POST]
        local_only: true
    conditions:
      - "{{ trigger.json.recommendationIds | default([]) | count > 0 }}"
    actions:
      - variables:
          rec_id: "{{ trigger.json.recommendationIds[0] }}"
      - action: rest_command.digarr_get_recommendation
        data:
          id: "{{ rec_id }}"
        response_variable: rec
      - action: notify.mobile_app_your_phone
        data:
          title: "{{ trigger.json.message }}"
          message: "Top pick: {{ rec.content.artist.name }}"
          data:
            actions:
              - action: "DIGARR_APPROVE_{{ rec_id }}"
                title: Approve
              - action: "DIGARR_REJECT_{{ rec_id }}"
                title: Reject

  - alias: Digarr notification button
    mode: queued
    triggers:
      - trigger: event
        event_type: mobile_app_notification_action
    conditions:
      - "{{ trigger.event.data.action is match('DIGARR_(APPROVE|REJECT)_[0-9]+$') }}"
    actions:
      - variables:
          parts: "{{ trigger.event.data.action.split('_') }}"
      - action: rest_command.digarr_get_recommendation
        data:
          id: "{{ parts[2] }}"
        response_variable: rec
      # An old notification must not undo a later decision.
      - condition: template
        value_template: "{{ rec.content.status == 'pending' }}"
      - action: rest_command.digarr_set_status
        data:
          id: "{{ parts[2] }}"
          status: "{{ 'approved' if parts[1] == 'APPROVE' else 'rejected' }}"
```

Load it from `configuration.yaml`, then restart Home Assistant:

```yaml
homeassistant:
  packages:
    digarr: !include packages/digarr.yaml
```

This gives you:

- `sensor.digarr_pending`, with the approved and rejected counts as attributes.
- `rest_command.digarr_run_scan`, for a dashboard button or a schedule.
- A phone notification with Approve and Reject after a scan that found something.

### Send scans to Home Assistant

1. In Digarr, an admin opens Settings > Connections > Notifications and adds a **Webhook** channel.
2. Set the URL to `http://<home-assistant>:8123/api/webhook/<your-webhook-id>`.
3. Turn on **Allow private network targets**, select only **Scan complete**, and save.

Test sends a sample without recommendations, so Home Assistant accepts it and shows nothing. Run a scan for the real thing.

This channel reports scans of admin accounts only, so the token has to belong to an admin account too. With more than one admin, add a condition such as `{{ trigger.json.userId == 1 }}` with your own user ID, because a token cannot read another account's recommendations.

Other events can drive automations too, such as a new approval request or an imported album. See the [payloads](../API.md#settings).

## Homepage

Pass the token to the [Homepage](https://gethomepage.dev) container as `HOMEPAGE_VAR_DIGARR_TOKEN`, then add this to `services.yaml`:

```yaml
- Media:
    - Digarr:
        icon: https://raw.githubusercontent.com/iuliandita/digarr/main/docs/logo.png
        href: http://digarr:3000
        widget:
          type: customapi
          url: http://digarr:3000/api/v1/recommendations/counts
          headers:
            Authorization: Bearer {{HOMEPAGE_VAR_DIGARR_TOKEN}}
          mappings:
            - field: pending
              label: Pending
              format: number
            - field: approved
              label: Approved
              format: number
            - field: rejected
              label: Rejected
              format: number
```

## Glance

Pass the token to the [Glance](https://github.com/glanceapp/glance) container as `DIGARR_TOKEN`, then add this widget to a column:

```yaml
- type: custom-api
  title: Digarr
  cache: 5m
  url: http://digarr:3000/api/v1/recommendations?status=pending&limit=5
  headers:
    Authorization: Bearer ${DIGARR_TOKEN}
  template: |
    <p class="size-h3 color-highlight">{{ .JSON.Int "total" }} pending</p>
    <ul class="list list-gap-10 margin-top-10">
      {{ range .JSON.Array "items" }}
      <li>{{ .String "artist.name" }} <span class="color-subdue">{{ printf "%.0f" (mul (.Float "score") 100) }}%</span></li>
      {{ end }}
    </ul>
```

## Homarr

[Homarr](https://homarr.dev/docs/management/custom-widgets/) 2.0 and later has custom widgets that can read an API with a bearer token. Use `http://digarr:3000` as the source and `/api/v1/recommendations/counts` as the request; it returns `all`, `pending`, `approved` and `rejected`. We have not tested a Homarr widget, so there is no ready-made one here yet.

## What was tested

The Home Assistant, Homepage and Glance examples ran against Digarr in December 2026 with the then-current container images. The phone notification was checked with a stand-in for the mobile app, so the buttons have not been tried on a real phone.
