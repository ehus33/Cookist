mock_provider "aws" {
  mock_data "aws_instance" {
    defaults = { id = "i-0123456789abcdef0" }
  }
}

variables {
  account_id         = "123456789012"
  region             = "us-west-2"
  worker_instance_id = "i-0123456789abcdef0"
}

run "audit_and_monitor_worker" {
  command = plan

  assert {
    condition = alltrue([
      aws_cloudtrail.audit.enable_logging,
      aws_cloudtrail.audit.is_multi_region_trail,
      aws_cloudtrail.audit.include_global_service_events,
      aws_cloudtrail.audit.enable_log_file_validation,
      aws_s3_bucket_public_access_block.audit.block_public_policy,
      aws_s3_bucket_public_access_block.audit.restrict_public_buckets,
    ])
    error_message = "The trail must log across regions into a private bucket and validate its log files."
  }

  assert {
    condition = toset(flatten([
      for selector in aws_cloudtrail.audit.advanced_event_selector : [
        for field in selector.field_selector : "${selector.name}:${field.field}=${join(",", coalesce(field.equals, field.starts_with, []))}"
      ]
      ])) == toset([
      "Account management events:eventCategory=Management",
      "Managed site S3 object writes:eventCategory=Data",
      "Managed site S3 object writes:resources.type=AWS::S3::Object",
      "Managed site S3 object writes:resources.ARN=arn:aws:s3:::cookist-123456789012-",
      "Managed site S3 object writes:readOnly=false",
    ])
    error_message = "The trail must include management events and scope S3 data events to managed-site writes."
  }

  assert {
    condition = (
      aws_cloudwatch_metric_alarm.worker["status"].metric_name == "StatusCheckFailed" &&
      aws_cloudwatch_metric_alarm.worker["status"].treat_missing_data == "breaching" &&
      aws_cloudwatch_metric_alarm.worker["cpu"].metric_name == "CPUUtilization" &&
      aws_cloudwatch_metric_alarm.worker["cpu"].threshold == 85 &&
      length(aws_cloudwatch_metric_alarm.worker["cpu"].alarm_actions) == 0
    )
    error_message = "The worker must have status and CPU alarms without implicit SNS notifications."
  }
}

run "reject_cross_account_notification_topic" {
  command = plan

  variables {
    alarm_topic_arn = "arn:aws:sns:us-west-2:210987654321:alerts"
  }

  expect_failures = [
    aws_cloudwatch_metric_alarm.worker["status"],
    aws_cloudwatch_metric_alarm.worker["cpu"],
  ]
}
