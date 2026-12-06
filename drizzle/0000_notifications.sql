CREATE TABLE `notifications` (
  `owner` TEXT NOT NULL,
  `draw_id` TEXT NOT NULL,
  `position` INTEGER NOT NULL,
  `sender_id` TEXT NOT NULL,
  `mode` TEXT NOT NULL,
  `template` TEXT NOT NULL,
  `language` TEXT NOT NULL,
  `name` TEXT NOT NULL,
  `phone` TEXT NOT NULL,
  `assignment` TEXT NOT NULL,
  `status` TEXT NOT NULL DEFAULT 'pending',
  `error_code` INTEGER,
  `updated_at` INTEGER NOT NULL,
  `created_at` INTEGER NOT NULL,
  PRIMARY KEY (`owner`, `draw_id`, `position`)
);
