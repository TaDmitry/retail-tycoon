import { GameWorkspace } from '@/widgets/game/GameWorkspace';
import { landingContent, LandingPage } from '@/widgets/home/Landing';
export default async function HomePage({ searchParams }: PageProps<'/[locale]'>) {
	const { game } = await searchParams;
	if (game === 'guest' || game === 'account')
		return (
			<GameWorkspace
				key={game}
				mode={game}
				{...await landingContent(game)}
			/>
		);
	return <LandingPage />;
}
