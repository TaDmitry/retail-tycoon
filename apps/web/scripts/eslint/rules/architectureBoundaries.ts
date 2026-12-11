import path from 'node:path';

import type { Rule } from 'eslint';

type FsdLayer = 'app' | 'widgets' | 'features' | 'entities' | 'shared';
type StaticImportNode = Extract<
	Rule.Node,
	{ type: 'ExportAllDeclaration' | 'ExportNamedDeclaration' | 'ImportDeclaration' }
>;

const FSD_LAYERS: FsdLayer[] = ['app', 'widgets', 'features', 'entities', 'shared'];
const SLICE_DEPTH: Partial<Record<FsdLayer, number>> = {
	entities: 1,
	features: 2,
	widgets: 2,
};
const GROUP_INTERNAL_SEGMENTS = new Set([
	'actions',
	'api',
	'constants',
	'hooks',
	'lib',
	'model',
	'tests',
	'types',
	'ui',
]);

function isFsdLayer(value: string | undefined): value is FsdLayer {
	return Boolean(value && FSD_LAYERS.includes(value as FsdLayer));
}

function isPathInside(parentPath: string, candidatePath: string): boolean {
	const relativePath = path.relative(parentPath, candidatePath);

	return relativePath !== '' && !relativePath.startsWith('..') && !path.isAbsolute(relativePath);
}

function resolveImportPath(sourceRoot: string, importerPath: string, importSource: string) {
	if (importSource.startsWith('@/')) {
		return path.resolve(sourceRoot, importSource.slice(2));
	}

	if (importSource.startsWith('.')) {
		return path.resolve(path.dirname(importerPath), importSource);
	}

	return undefined;
}

function getSourceSegments(sourceRoot: string, targetPath: string): string[] | undefined {
	if (!isPathInside(sourceRoot, targetPath)) {
		return undefined;
	}

	return path.relative(sourceRoot, targetPath).split(path.sep);
}

function isSameSlice(importerSegments: string[], targetSegments: string[], layer: FsdLayer) {
	const sliceDepth = SLICE_DEPTH[layer];

	if (!sliceDepth || importerSegments[0] !== layer) {
		return false;
	}

	return targetSegments
		.slice(0, sliceDepth + 1)
		.every((segment, index) => importerSegments[index] === segment);
}

function isSharedUiLocalImport(importerSegments: string[], targetSegments: string[]) {
	return (
		importerSegments[0] === 'shared' &&
		importerSegments[1] === 'ui' &&
		targetSegments[0] === 'shared' &&
		targetSegments[1] === 'ui'
	);
}

function isSameGroupInternalImport(
	importerSegments: string[],
	targetSegments: string[],
	targetLayer: FsdLayer
) {
	return (
		(targetLayer === 'features' || targetLayer === 'widgets') &&
		importerSegments[0] === targetLayer &&
		importerSegments[1] === targetSegments[1] &&
		GROUP_INTERNAL_SEGMENTS.has(targetSegments[2] ?? '')
	);
}

const architectureBoundariesRule: Rule.RuleModule = {
	meta: {
		type: 'problem',
		docs: {
			description: 'Enforce FSD and public API boundaries.',
		},
		messages: {
			deepImport:
				'Public API rule: import another slice or shared/ui only through its public entrypoint.',
			layerDependency: 'Layer rule: {{ importerLayer }} cannot import {{ targetLayer }}.',
		},
		schema: [],
	},
	create(context) {
		const sourceRoot = path.resolve(import.meta.dirname, '../../../src');
		const importerPath = context.physicalFilename || context.filename;
		const importerSegments = getSourceSegments(sourceRoot, importerPath);

		const checkImport = (node: StaticImportNode) => {
			const importSource = node.source?.value;

			if (typeof importSource !== 'string') {
				return;
			}

			const targetPath = resolveImportPath(sourceRoot, importerPath, importSource);

			if (!importerSegments) {
				return;
			}

			const targetSegments = targetPath && getSourceSegments(sourceRoot, targetPath);

			if (!targetSegments) {
				return;
			}

			const importerLayer = importerSegments[0];
			const targetLayer = targetSegments[0];

			if (!isFsdLayer(importerLayer) || !isFsdLayer(targetLayer)) {
				return;
			}

			const importerLayerIndex = FSD_LAYERS.indexOf(importerLayer);
			const targetLayerIndex = FSD_LAYERS.indexOf(targetLayer);

			if (targetLayerIndex < importerLayerIndex) {
				context.report({
					node,
					messageId: 'layerDependency',
					data: { importerLayer, targetLayer },
				});

				return;
			}

			if (
				targetLayer === 'shared' &&
				targetSegments[1] === 'ui' &&
				targetSegments.length > 2 &&
				!isSharedUiLocalImport(importerSegments, targetSegments)
			) {
				context.report({ node, messageId: 'deepImport' });

				return;
			}

			const sliceDepth = SLICE_DEPTH[targetLayer];

			if (
				sliceDepth &&
				targetSegments.length > sliceDepth + 1 &&
				!isSameSlice(importerSegments, targetSegments, targetLayer) &&
				!isSameGroupInternalImport(importerSegments, targetSegments, targetLayer)
			) {
				context.report({ node, messageId: 'deepImport' });
			}
		};

		return {
			ExportAllDeclaration: checkImport,
			ExportNamedDeclaration: checkImport,
			ImportDeclaration: checkImport,
		};
	},
};

export default architectureBoundariesRule;
