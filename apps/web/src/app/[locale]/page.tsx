import { LandingPage } from '@/widgets/home/Landing';

export default async function HomePage({ searchParams }: PageProps<'/[locale]'>) {
	const { game } = await searchParams;
	return <LandingPage mode={game === 'guest' || game === 'account' ? game : undefined} />;
}
