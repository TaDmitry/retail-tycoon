import type { UserConfig } from '@commitlint/types';
import { RuleConfigSeverity } from '@commitlint/types';

export default {
	extends: ['@commitlint/config-conventional'],
	rules: {
		'type-enum': [
			RuleConfigSeverity.Error,
			'always',
			['feat', 'fix', 'docs', 'style', 'refactor', 'test', 'chore'],
		],
		'body-max-line-length': [RuleConfigSeverity.Error, 'always', 200],
		'header-max-length': [RuleConfigSeverity.Error, 'always', 120],
		'subject-case': [RuleConfigSeverity.Disabled],
	},
} satisfies UserConfig;
