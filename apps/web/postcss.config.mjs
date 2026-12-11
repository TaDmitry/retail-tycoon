export default {
	plugins:
		process.env.NODE_ENV === 'production'
			? [
					[
						'postcss-pxtorem',
						{ rootValue: 16, propList: ['font', 'font-size', 'line-height', 'letter-spacing'] },
					],
				]
			: [],
};
